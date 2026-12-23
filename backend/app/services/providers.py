"""LLM provider adapters: OpenAI-compatible, Anthropic, and a built-in mock model.

Each adapter keeps its own wire-format message list and exposes:

    system(text) / add_user(text, images) / add_assistant(text, tool_calls, reasoning)
    add_tool_results(results) / stream(tools, effort) -> async iterator of events

Events: {"type": "reasoning"|"text", "text": str}
        {"type": "tool_call", "id", "name", "arguments": str}
        {"type": "usage", "usage": {...}}
        {"type": "finish", "reason": str}
"""
import asyncio
import json
import re
import secrets
import time
from typing import Any, AsyncIterator, Optional

import httpx


class ProviderError(Exception):
    def __init__(self, message: str, retryable: bool = True):
        super().__init__(message)
        self.message = message
        self.retryable = retryable


EFFORT_THINKING_BUDGET = {"low": 1024, "medium": 2048, "high": 4096, "xhigh": 8192, "max": 16000}


def normalize_usage(*, input_total=0, output=0, cache_read=0, cache_write=0) -> dict:
    input_total = int(input_total or 0)
    cache_read = min(int(cache_read or 0), input_total)
    cache_write = min(int(cache_write or 0), input_total - cache_read)
    return {
        "input_tokens": input_total,
        "output_tokens": int(output or 0),
        "cache_read_tokens": cache_read,
        "cache_write_tokens": cache_write,
        "cache_miss_tokens": input_total - cache_read,
    }


def _openai_url(base: str) -> str:
    base = (base or "").strip().rstrip("/")
    if not base:
        raise ProviderError("接口未配置 Base URL", retryable=False)
    if base.endswith("/chat/completions"):
        return base
    if re.search(r"/v\d+(alpha|beta)?$", base):
        return base + "/chat/completions"
    return base + "/v1/chat/completions"


def _anthropic_url(base: str) -> str:
    base = (base or "").strip().rstrip("/")
    if not base:
        raise ProviderError("接口未配置 Base URL", retryable=False)
    if base.endswith("/messages"):
        return base
    if re.search(r"/v\d+$", base):
        return base + "/messages"
    return base + "/v1/messages"


def _responses_url(base: str) -> str:
    base = (base or "").strip().rstrip("/")
    if not base:
        raise ProviderError("接口未配置 Base URL", retryable=False)
    if base.endswith("/responses"):
        return base
    if re.search(r"/v\d+(alpha|beta)?$", base):
        return base + "/responses"
    return base + "/v1/responses"


def _host_of(url: str) -> str:
    try:
        from urllib.parse import urlparse

        h = urlparse(str(url or "")).hostname or ""
        return h[4:] if h.startswith("www.") else h
    except Exception:
        return ""


def _server_call_label(name: str, action: dict, kind: str) -> str:
    at = str(action.get("type") or "")
    if at == "search":
        qs = [str(q) for q in (action.get("queries") or []) if str(q).strip()]
        q = " / ".join(qs[:2])
        return ("联网搜索：" + q[:48]) if q else "联网搜索"
    if at == "open_page":
        return "打开网页：" + (_host_of(action.get("url")) or str(action.get("url") or "")[:24])
    if at == "find_in_page":
        return "页内查找：" + str(action.get("pattern") or "")[:24]
    if at == "read_link":
        return "读取网页：" + (_host_of(action.get("url")) or str(action.get("url") or "")[:24])
    if kind in ("image_search", "deep_image_search"):
        return "图片搜索"
    return "联网搜索" if "web_search" in (name or "") else "读取网页"


def _server_call_result(call: dict) -> tuple[str, str]:
    """Return (state, output) for a finished DeepSeek server-side tool call."""
    err = call.get("error")
    if isinstance(err, dict) and err.get("code"):
        return "output-error", f"调用失败：{err.get('code')}"
    if call.get("status") not in (None, "completed"):
        return "output-error", "调用未完成"
    sources = call.get("sources")
    if isinstance(sources, list) and sources:
        lines = []
        for i, s in enumerate(sources[:8], 1):
            if not isinstance(s, dict):
                continue
            title = str(s.get("title") or "").strip() or str(s.get("url") or "")
            url = str(s.get("url") or "")
            snip = str(s.get("snippet") or "")
            site = str(s.get("site_name") or "")
            line = f"{i}. {title}\n   {url}"
            if snip:
                line += f"\n   {snip[:200]}"
            if site:
                line += f"\n   来源：{site}"
            lines.append(line)
        if lines:
            return "output-available", "\n".join(lines)
    page = call.get("page")
    if isinstance(page, dict) and page.get("url"):
        t = str(page.get("title") or "")
        return "output-available", f"《{t}》\n{page.get('url')}"
    return "output-available", "（完成）"


class BaseAdapter:
    def __init__(self, provider: dict, model: dict):
        self.provider = provider
        self.model = model
        # set by the agent for DeepSeek official API (deepseek-flash)
        self.native_web = False
        self.want_title = False

    def system(self, text: str) -> None:
        raise NotImplementedError

    def add_user(self, text: str, images: Optional[list[dict]] = None) -> None:
        raise NotImplementedError

    def add_assistant(self, text: str, tool_calls: list[dict], reasoning: str = "") -> None:
        raise NotImplementedError

    def add_tool_results(self, results: list[dict]) -> None:
        raise NotImplementedError

    def stream(self, tools: list[dict], effort: str) -> AsyncIterator[dict]:
        raise NotImplementedError


class OpenAIAdapter(BaseAdapter):
    def __init__(self, provider: dict, model: dict):
        super().__init__(provider, model)
        self.messages: list[dict] = []

    def system(self, text: str) -> None:
        self.messages.append({"role": "system", "content": text})

    def add_user(self, text: str, images: Optional[list[dict]] = None) -> None:
        images = images or []
        if not images:
            self.messages.append({"role": "user", "content": text or "（空消息）"})
            return
        content: list[dict] = []
        if text:
            content.append({"type": "text", "text": text})
        for img in images:
            content.append({
                "type": "image_url",
                "image_url": {"url": f"data:{img['media_type']};base64,{img['data']}"},
            })
        self.messages.append({"role": "user", "content": content})

    def add_assistant(self, text: str, tool_calls: list[dict], reasoning: str = "") -> None:
        msg: dict[str, Any] = {"role": "assistant", "content": text or (None if tool_calls else "")}
        if tool_calls:
            msg["tool_calls"] = [
                {
                    "id": tc["id"],
                    "type": "function",
                    "function": {"name": tc["name"], "arguments": tc.get("arguments") or "{}"},
                }
                for tc in tool_calls
            ]
        if reasoning:
            msg["reasoning_content"] = reasoning
        self.messages.append(msg)

    def add_tool_results(self, results: list[dict]) -> None:
        for r in results:
            self.messages.append({
                "role": "tool",
                "tool_call_id": r["tool_call_id"],
                "content": r.get("output") or "",
            })

    def _is_deepseek(self) -> bool:
        return "deepseek" in str(self.provider.get("base_url") or "").lower()

    def _server_tool_events(self, ste: dict) -> list[dict]:
        etype = ste.get("type")
        call = ste.get("call") if isinstance(ste.get("call"), dict) else {}
        if not call:
            return []
        cid = str(call.get("id") or "")
        kind = str(call.get("kind") or "")
        ctype = str(call.get("type") or ("deepseek_read_url" if kind == "read_link" else "deepseek_web_search"))
        action = call.get("action") if isinstance(call.get("action"), dict) else {}
        label = _server_call_label(ctype, action, kind)
        if etype == "call_started":
            return [{"type": "server_tool", "phase": "start", "id": cid, "name": ctype, "label": label}]
        if etype == "call_completed":
            state, out = _server_call_result(call)
            return [{"type": "server_tool", "phase": "done", "id": cid, "name": ctype, "label": label, "state": state, "output": out}]
        return []

    async def stream(self, tools: list[dict], effort: str) -> AsyncIterator[dict]:
        url = _openai_url(self.provider.get("base_url") or "")
        headers = {
            "Authorization": f"Bearer {self.provider.get('api_key') or ''}",
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
        }
        tool_defs = [
            {"type": "function", "function": {"name": t["name"], "description": t["description"], "parameters": t["parameters"]}}
            for t in tools
        ]
        if self.native_web:
            # DeepSeek 服务端联网工具：由模型自行决定搜索 / 阅读链接，客户端无需执行
            tool_defs = tool_defs + [{"type": "deepseek_web_search"}, {"type": "deepseek_read_url"}]
        base_body: dict[str, Any] = {
            "model": self.model.get("upstream_name") or self.model["id"],
            "messages": self.messages,
            "stream": True,
        }
        if tool_defs:
            base_body["tools"] = tool_defs
            base_body["tool_choice"] = "auto"
        if self.want_title:
            base_body["title"] = {"enabled": True}
        deepseek = self._is_deepseek()
        if effort == "off":
            if deepseek:
                base_body["thinking"] = {"type": "disabled"}
        elif self.model.get("supports_reasoning") and effort:
            eff = effort
            if deepseek:
                eff = {"low": "low", "medium": "high", "high": "high", "xhigh": "max", "max": "max"}.get(effort, effort)
            base_body["reasoning_effort"] = eff

        # progressive fallback for providers that reject optional fields
        full = dict(base_body)
        full["stream_options"] = {"include_usage": True}
        variants: list[tuple[dict, bool]] = [(full, True)]
        cur = dict(full)
        if "title" in cur:
            cur = {k: v for k, v in cur.items() if k != "title"}
            variants.append((cur, True))
        if any(isinstance(t, dict) and t.get("type") in ("deepseek_web_search", "deepseek_read_url") for t in cur.get("tools") or []):
            cur = dict(cur)
            cur["tools"] = [
                t for t in (cur.get("tools") or [])
                if not (isinstance(t, dict) and t.get("type") in ("deepseek_web_search", "deepseek_read_url"))
            ]
            if not cur["tools"]:
                cur.pop("tools", None)
                cur.pop("tool_choice", None)
            variants.append((cur, True))
        if "reasoning_effort" in cur:
            cur = {k: v for k, v in cur.items() if k != "reasoning_effort"}
            variants.append((cur, True))
        if "thinking" in cur:
            cur = {k: v for k, v in cur.items() if k != "thinking"}
            variants.append((cur, True))
        if "stream_options" in cur:
            cur = {k: v for k, v in cur.items() if k != "stream_options"}
            variants.append((cur, False))

        last_error = "模型接口调用失败"
        for body, has_usage_chunk in variants:
            try:
                async for ev in self._stream_once(url, headers, body, has_usage_chunk):
                    yield ev
                return
            except _RetryVariant as rv:
                last_error = str(rv)
                continue
            except ProviderError:
                raise
        raise ProviderError(last_error)

    async def _stream_once(self, url: str, headers: dict, body: dict, has_usage_chunk: bool) -> AsyncIterator[dict]:
        usage_in = usage_out = cache_read = 0
        text_accum: list[str] = []
        reasoning_accum: list[str] = []
        tool_acc: dict[int, dict] = {}
        finish_reason = "stop"
        title_sent = False

        async with httpx.AsyncClient(timeout=httpx.Timeout(connect=20.0, read=600.0, write=60.0, pool=30.0)) as client:
            async with client.stream("POST", url, headers=headers, json=body) as resp:
                if resp.status_code >= 400:
                    raw = (await resp.aread()).decode("utf-8", "replace")[:600]
                    msg = raw
                    try:
                        j = json.loads(raw)
                        err = j.get("error")
                        if isinstance(err, dict):
                            msg = err.get("message") or raw
                        elif isinstance(err, str):
                            msg = err
                        elif j.get("message"):
                            msg = j["message"]
                    except Exception:
                        pass
                    if resp.status_code in (400, 422) and idx_is_retryable(body, msg):
                        raise _RetryVariant(f"HTTP {resp.status_code}: {msg}")
                    raise ProviderError(f"接口返回 {resp.status_code}：{msg[:300]}")
                async for line in resp.aiter_lines():
                    line = line.strip()
                    if not line or line.startswith(":"):
                        continue
                    if line.startswith("data:"):
                        data = line[5:].strip()
                    elif line.startswith("{"):
                        data = line
                    else:
                        continue
                    if data == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data)
                    except Exception:
                        continue
                    if isinstance(chunk, dict) and chunk.get("error"):
                        err = chunk["error"]
                        emsg = err.get("message") if isinstance(err, dict) else str(err)
                        raise ProviderError(f"接口错误：{emsg}")
                    u = chunk.get("usage") if isinstance(chunk, dict) else None
                    if isinstance(u, dict):
                        usage_in = int(u.get("prompt_tokens") or usage_in or 0)
                        usage_out = int(u.get("completion_tokens") or usage_out or 0)
                        details = u.get("prompt_tokens_details") or {}
                        if isinstance(details, dict) and details.get("cached_tokens") is not None:
                            cache_read = int(details.get("cached_tokens") or 0)
                    for choice in chunk.get("choices") or []:
                        delta = choice.get("delta") or {}
                        ste = choice.get("server_tool_event")
                        if isinstance(ste, dict):
                            for sev in self._server_tool_events(ste):
                                yield sev
                        if choice.get("finish_reason"):
                            finish_reason = choice["finish_reason"]
                        ttl = delta.get("title")
                        if isinstance(ttl, str) and ttl.strip() and not title_sent:
                            title_sent = True
                            yield {"type": "title", "title": ttl.strip()}
                        rc = delta.get("reasoning_content") or delta.get("reasoning")
                        if isinstance(rc, str) and rc:
                            reasoning_accum.append(rc)
                            yield {"type": "reasoning", "text": rc}
                        c = delta.get("content")
                        if isinstance(c, str) and c:
                            text_accum.append(c)
                            yield {"type": "text", "text": c}
                        for tc in delta.get("tool_calls") or []:
                            i = int(tc.get("index") or 0)
                            slot = tool_acc.setdefault(i, {"id": "", "name": "", "arguments": ""})
                            if tc.get("id"):
                                slot["id"] = tc["id"]
                            fn = tc.get("function") or {}
                            if fn.get("name"):
                                slot["name"] += fn["name"]
                            if fn.get("arguments"):
                                slot["arguments"] += fn["arguments"]

        for i in sorted(tool_acc):
            slot = tool_acc[i]
            if not slot["name"]:
                continue
            if not slot["id"]:
                slot["id"] = "call_" + secrets.token_hex(6)
            yield {"type": "tool_call", "id": slot["id"], "name": slot["name"], "arguments": slot["arguments"] or "{}"}

        if not has_usage_chunk and not usage_in:
            # estimate when the provider did not report usage
            prompt_chars = sum(len(json.dumps(m, ensure_ascii=False)) for m in self.messages)
            usage_in = max(1, prompt_chars // 3)
            usage_out = max(1, sum(len(t) for t in text_accum + reasoning_accum) // 2)
        if not usage_out:
            # some providers only send usage without counts on last chunk
            est_out = sum(len(t) for t in text_accum + reasoning_accum) // 2
            usage_out = usage_out or est_out
        yield {"type": "usage", "usage": normalize_usage(input_total=usage_in, output=usage_out, cache_read=cache_read)}
        reason = "tool_calls" if tool_acc else ("length" if finish_reason == "length" else "stop")
        yield {"type": "finish", "reason": reason}


class _RetryVariant(Exception):
    pass


def idx_is_retryable(body: dict, msg: str) -> bool:
    """Decide whether a 400/422 from an OpenAI-compatible endpoint looks like an unsupported optional parameter."""
    low = (msg or "").lower()
    hints = ["reasoning_effort", "reasoning", "stream_options", "include_usage", "unknown", "unrecognized",
             "unsupported", "extra", "invalid", "not support", "unexpected", "无效", "不支持", "未知",
             "thinking", "title", "deepseek_web_search", "deepseek_read_url", "server_tool", "cannot be used together"]
    if any(h in low for h in hints):
        return True
    return False


class AnthropicAdapter(BaseAdapter):
    def __init__(self, provider: dict, model: dict):
        super().__init__(provider, model)
        self.system_blocks: list[dict] = []
        self.messages: list[dict] = []
        self._pending_thinking: list[dict] = []

    def system(self, text: str) -> None:
        self.system_blocks = [{"type": "text", "text": text, "cache_control": {"type": "ephemeral"}}]

    def add_user(self, text: str, images: Optional[list[dict]] = None) -> None:
        images = images or []
        content: list[dict] = []
        for img in images:
            content.append({
                "type": "image",
                "source": {"type": "base64", "media_type": img["media_type"], "data": img["data"]},
            })
        content.append({"type": "text", "text": text or "（空消息）"})
        if self.messages and self.messages[-1]["role"] == "user":
            self.messages[-1]["content"].extend(content)
        else:
            self.messages.append({"role": "user", "content": content})

    def add_assistant(self, text: str, tool_calls: list[dict], reasoning: str = "") -> None:
        content: list[dict] = []
        if self._pending_thinking:
            content.extend(self._pending_thinking)
            self._pending_thinking = []
        if text:
            content.append({"type": "text", "text": text})
        for tc in tool_calls:
            try:
                inp = json.loads(tc.get("arguments") or "{}")
            except Exception:
                inp = {}
            if not isinstance(inp, dict):
                inp = {}
            content.append({"type": "tool_use", "id": tc["id"], "name": tc["name"], "input": inp})
        if not content:
            content.append({"type": "text", "text": "……"})
        self.messages.append({"role": "assistant", "content": content})

    def add_tool_results(self, results: list[dict]) -> None:
        blocks = []
        for r in results:
            blocks.append({
                "type": "tool_result",
                "tool_use_id": r["tool_call_id"],
                "content": (r.get("output") or "")[:60000] or "（无输出）",
                "is_error": bool(r.get("is_error")),
            })
        self.messages.append({"role": "user", "content": blocks})

    async def stream(self, tools: list[dict], effort: str) -> AsyncIterator[dict]:
        url = _anthropic_url(self.provider.get("base_url") or "")
        headers = {
            "x-api-key": self.provider.get("api_key") or "",
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
            "accept": "text/event-stream",
        }
        thinking = bool(self.model.get("supports_reasoning")) and effort != "off"
        budget = EFFORT_THINKING_BUDGET.get(effort or "high", 4096)
        body: dict[str, Any] = {
            "model": self.model.get("upstream_name") or self.model["id"],
            "max_tokens": budget + 8192 if thinking else 8192,
            "messages": self.messages,
            "stream": True,
        }
        if self.system_blocks:
            body["system"] = self.system_blocks
        if tools:
            body["tools"] = [
                {"name": t["name"], "description": t["description"], "input_schema": t["parameters"]}
                for t in tools
            ]
        if thinking:
            body["thinking"] = {"type": "enabled", "budget_tokens": budget}
        else:
            body["temperature"] = 0.7

        try:
            async for ev in self._do_stream(url, headers, body):
                yield ev
            return
        except _AnthropicRetry:
            pass
        # retry without extended thinking
        body.pop("thinking", None)
        body.pop("temperature", None)
        body["temperature"] = 1
        body["max_tokens"] = 8192
        async for ev in self._do_stream(url, headers, body):
            yield ev

    async def _do_stream(self, url: str, headers: dict, body: dict) -> AsyncIterator[dict]:
        usage = {"input": 0, "output": 0, "cache_read": 0, "cache_write": 0}
        blocks: dict[int, dict] = {}
        finish_reason = "stop"
        async with httpx.AsyncClient(timeout=httpx.Timeout(connect=20.0, read=600.0, write=60.0, pool=30.0)) as client:
            async with client.stream("POST", url, headers=headers, json=body) as resp:
                if resp.status_code >= 400:
                    raw = (await resp.aread()).decode("utf-8", "replace")[:600]
                    msg = raw
                    try:
                        j = json.loads(raw)
                        e = j.get("error")
                        if isinstance(e, dict):
                            msg = e.get("message") or raw
                    except Exception:
                        pass
                    low = msg.lower()
                    if resp.status_code in (400, 422) and "thinking" in body and (
                        "thinking" in low or "budget" in low or "temperature" in low
                    ):
                        raise _AnthropicRetry()
                    raise ProviderError(f"接口返回 {resp.status_code}：{msg[:300]}")
                event_name = ""
                async for line in resp.aiter_lines():
                    line = line.rstrip("\r")
                    if line == "":
                        event_name = ""
                        continue
                    if line.startswith("event:"):
                        event_name = line[6:].strip()
                        continue
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if not data:
                        continue
                    try:
                        payload = json.loads(data)
                    except Exception:
                        continue
                    etype = payload.get("type") or event_name
                    if etype == "message_start":
                        u = (payload.get("message") or {}).get("usage") or {}
                        usage["input"] = int(u.get("input_tokens") or 0)
                        usage["cache_read"] = int(u.get("cache_read_input_tokens") or 0)
                        usage["cache_write"] = int(u.get("cache_creation_input_tokens") or 0)
                        usage["output"] = int(u.get("output_tokens") or 0)
                    elif etype == "content_block_start":
                        idx = int(payload.get("index") or 0)
                        cb = payload.get("content_block") or {}
                        btype = cb.get("type")
                        if btype == "thinking":
                            blocks[idx] = {"type": "thinking", "text": "", "signature": ""}
                        elif btype == "text":
                            blocks[idx] = {"type": "text", "text": ""}
                        elif btype == "tool_use":
                            blocks[idx] = {"type": "tool_use", "id": cb.get("id") or ("toolu_" + secrets.token_hex(6)), "name": cb.get("name") or "", "json": ""}
                    elif etype == "content_block_delta":
                        idx = int(payload.get("index") or 0)
                        delta = payload.get("delta") or {}
                        dt = delta.get("type")
                        b = blocks.get(idx)
                        if b is None:
                            continue
                        if dt == "text_delta":
                            t = delta.get("text") or ""
                            b["text"] += t
                            if t:
                                yield {"type": "text", "text": t}
                        elif dt == "thinking_delta":
                            t = delta.get("thinking") or ""
                            b["text"] += t
                            if t:
                                yield {"type": "reasoning", "text": t}
                        elif dt == "signature_delta":
                            b["signature"] = b.get("signature", "") + (delta.get("signature") or "")
                        elif dt == "input_json_delta":
                            b["json"] += delta.get("partial_json") or ""
                    elif etype == "content_block_stop":
                        idx = int(payload.get("index") or 0)
                        b = blocks.get(idx)
                        if b and b["type"] == "tool_use" and b.get("name"):
                            yield {"type": "tool_call", "id": b["id"], "name": b["name"], "arguments": b.get("json") or "{}"}
                    elif etype == "message_delta":
                        d = payload.get("delta") or {}
                        if d.get("stop_reason"):
                            finish_reason = d["stop_reason"]
                        u = payload.get("usage") or {}
                        if u.get("output_tokens") is not None:
                            usage["output"] = int(u.get("output_tokens") or 0)
                        if u.get("input_tokens") is not None:
                            usage["input"] = int(u.get("input_tokens") or 0)
                    elif etype == "message_stop":
                        # remember thinking blocks so they can be echoed back in tool loops
                        self._pending_thinking = [
                            {"type": "thinking", "thinking": b["text"], "signature": b.get("signature", "")}
                            for _, b in sorted(blocks.items())
                            if b.get("type") == "thinking" and (b.get("text") or b.get("signature"))
                        ]
                        total_in = usage["input"] + usage["cache_read"] + usage["cache_write"]
                        yield {
                            "type": "usage",
                            "usage": normalize_usage(
                                input_total=total_in,
                                output=usage["output"],
                                cache_read=usage["cache_read"],
                                cache_write=usage["cache_write"],
                            ),
                        }
                        has_tools = any(b.get("type") == "tool_use" and b.get("name") for b in blocks.values())
                        reason = "tool_calls" if has_tools or finish_reason == "tool_use" else ("length" if finish_reason == "max_tokens" else "stop")
                        yield {"type": "finish", "reason": reason}
                    elif etype == "error":
                        err = payload.get("error") or {}
                        raise ProviderError(f"接口错误：{err.get('message') or data[:200]}")


class _AnthropicRetry(Exception):
    pass


class OpenAIResponsesAdapter(BaseAdapter):
    """OpenAI Responses API (/v1/responses) 适配器。

    使用 input items 数组与扁平 function 工具定义；流式事件为 response.* 事件。
    """

    RESPONSES_EFFORT = {"low": "low", "medium": "medium", "high": "high", "xhigh": "high", "max": "high"}

    def __init__(self, provider: dict, model: dict):
        super().__init__(provider, model)
        self.instructions = ""
        self.input_items: list[dict] = []

    def system(self, text: str) -> None:
        self.instructions = text

    def add_user(self, text: str, images: Optional[list[dict]] = None) -> None:
        images = images or []
        content: list[dict] = []
        if text or not images:
            content.append({"type": "input_text", "text": text or "（空消息）"})
        for img in images:
            content.append({
                "type": "input_image",
                "image_url": f"data:{img['media_type']};base64,{img['data']}",
            })
        self.input_items.append({"role": "user", "content": content})

    def add_assistant(self, text: str, tool_calls: list[dict], reasoning: str = "") -> None:
        if text:
            self.input_items.append({"role": "assistant", "content": [{"type": "output_text", "text": text}]})
        elif not tool_calls:
            self.input_items.append({"role": "assistant", "content": [{"type": "output_text", "text": "……"}]})
        for tc in tool_calls:
            self.input_items.append({
                "type": "function_call",
                "call_id": tc.get("id") or ("call_" + secrets.token_hex(6)),
                "name": tc.get("name") or "",
                "arguments": tc.get("arguments") or "{}",
            })

    def add_tool_results(self, results: list[dict]) -> None:
        for r in results:
            self.input_items.append({
                "type": "function_call_output",
                "call_id": r.get("tool_call_id") or "",
                "output": r.get("output") or "",
            })

    async def stream(self, tools: list[dict], effort: str) -> AsyncIterator[dict]:
        url = _responses_url(self.provider.get("base_url") or "")
        headers = {
            "Authorization": f"Bearer {self.provider.get('api_key') or ''}",
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
        }
        tool_defs = [
            {
                "type": "function",
                "name": t["name"],
                "description": t.get("description") or "",
                "parameters": t.get("parameters") or {"type": "object", "properties": {}},
            }
            for t in tools
        ]
        body: dict[str, Any] = {
            "model": self.model.get("upstream_name") or self.model["id"],
            "input": self.input_items,
            "stream": True,
        }
        if self.instructions:
            body["instructions"] = self.instructions
        if tool_defs:
            body["tools"] = tool_defs
            body["tool_choice"] = "auto"
        can_reason = bool(self.model.get("supports_reasoning")) and bool(effort) and effort != "off"
        if can_reason:
            body["reasoning"] = {"effort": self.RESPONSES_EFFORT.get(effort, "medium")}

        variants: list[dict] = [dict(body)]
        if can_reason:
            variants.append({k: v for k, v in body.items() if k != "reasoning"})
        last_error = "模型接口调用失败"
        for b in variants:
            try:
                async for ev in self._stream_once(url, headers, b):
                    yield ev
                return
            except _RetryVariant as rv:
                last_error = str(rv)
                continue
            except ProviderError:
                raise
        raise ProviderError(last_error)

    async def _stream_once(self, url: str, headers: dict, body: dict) -> AsyncIterator[dict]:
        usage_in = usage_out = cache_read = 0
        text_accum: list[str] = []
        reasoning_accum: list[str] = []
        calls: dict[int, dict] = {}
        finish_reason = "stop"
        async with httpx.AsyncClient(timeout=httpx.Timeout(connect=20.0, read=600.0, write=60.0, pool=30.0)) as client:
            async with client.stream("POST", url, headers=headers, json=body) as resp:
                if resp.status_code >= 400:
                    raw = (await resp.aread()).decode("utf-8", "replace")[:600]
                    msg = raw
                    try:
                        j = json.loads(raw)
                        err = j.get("error")
                        if isinstance(err, dict):
                            msg = err.get("message") or raw
                        elif isinstance(err, str):
                            msg = err
                        elif j.get("message"):
                            msg = j["message"]
                    except Exception:
                        pass
                    if resp.status_code in (400, 422) and idx_is_retryable(body, msg):
                        raise _RetryVariant(f"HTTP {resp.status_code}: {msg}")
                    raise ProviderError(f"接口返回 {resp.status_code}：{msg[:300]}")
                async for line in resp.aiter_lines():
                    line = line.strip()
                    if not line or line.startswith(":") or not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if not data or data == "[DONE]":
                        continue
                    try:
                        ev = json.loads(data)
                    except Exception:
                        continue
                    if not isinstance(ev, dict):
                        continue
                    etype = str(ev.get("type") or "")
                    if etype in ("error", "response.failed"):
                        err = ev.get("error") or (ev.get("response") or {}).get("error") or {}
                        if isinstance(err, dict):
                            emsg = err.get("message") or json.dumps(err, ensure_ascii=False)[:200]
                        else:
                            emsg = str(err or data[:200])
                        # 可选字段（如 reasoning）不被支持时也能降级重试
                        if idx_is_retryable(body, emsg):
                            raise _RetryVariant(f"接口错误：{emsg}")
                        raise ProviderError(f"接口错误：{emsg}")
                    if etype == "response.output_text.delta":
                        t = ev.get("delta")
                        if isinstance(t, str) and t:
                            text_accum.append(t)
                            yield {"type": "text", "text": t}
                    elif etype in ("response.reasoning_summary_text.delta", "response.reasoning_text.delta"):
                        t = ev.get("delta")
                        if isinstance(t, str) and t:
                            reasoning_accum.append(t)
                            yield {"type": "reasoning", "text": t}
                    elif etype == "response.output_item.added":
                        item = ev.get("item") or {}
                        if item.get("type") == "function_call":
                            oi = int(ev.get("output_index") or 0)
                            calls[oi] = {
                                "id": item.get("call_id") or item.get("id") or ("call_" + secrets.token_hex(6)),
                                "name": item.get("name") or "",
                                "arguments": item.get("arguments") or "",
                            }
                    elif etype == "response.function_call_arguments.delta":
                        oi = int(ev.get("output_index") or 0)
                        slot = calls.get(oi)
                        if slot is not None:
                            slot["arguments"] += ev.get("delta") or ""
                    elif etype == "response.output_item.done":
                        item = ev.get("item") or {}
                        if item.get("type") == "function_call":
                            oi = int(ev.get("output_index") or 0)
                            calls[oi] = {
                                "id": item.get("call_id") or item.get("id") or ("call_" + secrets.token_hex(6)),
                                "name": item.get("name") or "",
                                "arguments": item.get("arguments") or "",
                            }
                    elif etype == "response.completed":
                        r = ev.get("response") or {}
                        u = r.get("usage") or {}
                        usage_in = int(u.get("input_tokens") or 0)
                        usage_out = int(u.get("output_tokens") or 0)
                        det = u.get("input_tokens_details") or {}
                        if isinstance(det, dict):
                            cache_read = int(det.get("cached_tokens") or 0)
                        if r.get("status") == "incomplete":
                            reason = (r.get("incomplete_details") or {}).get("reason") or ""
                            if reason == "max_output_tokens":
                                finish_reason = "length"
        for oi in sorted(calls):
            slot = calls[oi]
            if not slot.get("name"):
                continue
            yield {"type": "tool_call", "id": slot["id"], "name": slot["name"], "arguments": slot["arguments"] or "{}"}
        if not usage_in:
            prompt_chars = sum(len(json.dumps(m, ensure_ascii=False)) for m in self.input_items)
            usage_in = max(1, prompt_chars // 3)
        if not usage_out:
            usage_out = max(1, sum(len(t) for t in text_accum + reasoning_accum) // 2)
        yield {"type": "usage", "usage": normalize_usage(input_total=usage_in, output=usage_out, cache_read=cache_read)}
        reason = "tool_calls" if calls else ("length" if finish_reason == "length" else "stop")
        yield {"type": "finish", "reason": reason}


class MockAdapter(BaseAdapter):
    """Built-in offline demo model: streams scripted markdown, exercises real tool calls."""

    def __init__(self, provider: dict, model: dict):
        super().__init__(provider, model)
        self.sys_text = ""
        self.turns: list[dict] = []

    def system(self, text: str) -> None:
        self.sys_text = text

    def add_user(self, text: str, images: Optional[list[dict]] = None) -> None:
        self.turns.append({"role": "user", "text": text or "", "images": len(images or [])})

    def add_assistant(self, text: str, tool_calls: list[dict], reasoning: str = "") -> None:
        self.turns.append({"role": "assistant", "text": text or "", "tool_calls": tool_calls, "reasoning": reasoning})

    def add_tool_results(self, results: list[dict]) -> None:
        self.turns.append({"role": "tools", "results": results})

    def _last_user(self) -> str:
        for t in reversed(self.turns):
            if t["role"] == "user":
                return t["text"]
        return ""

    async def _chunks(self, text: str, size: int = 10, delay: float = 0.008):
        for i in range(0, len(text), size):
            yield text[i:i + size]
            await asyncio.sleep(delay)

    async def stream(self, tools: list[dict], effort: str) -> AsyncIterator[dict]:
        user_text = self._last_user()
        has_tools = False
        for t in reversed(self.turns):
            if t["role"] == "user":
                break
            if t["role"] == "tools":
                has_tools = True
                break

        emitted: list[str] = []

        def note(s: str):
            emitted.append(s)
            return s

        if has_tools:
            results = []
            for t in reversed(self.turns):
                if t["role"] == "tools":
                    results = t["results"]
                    break
            r = results[0] if results else {"name": "", "output": ""}
            out = r.get("output") or ""
            if r.get("name") == "render_figure":
                m = re.search(r"(/output/[^\s，,（）]+\.svg)", out)
                img = f"\n\n![函数图像]({m.group(1)})\n" if m else ""
                final = note(
                    "图已经画好了。" + img +
                    "\n图像带有坐标轴、交点标注和阴影区域，可以在下方文件卡片里下载，也可以把它导出进 PDF 讲义：\n\n"
                    "+++ details 图像里能看出什么\n\n"
                    "- 两条曲线的交点坐标正是方程的解；\n"
                    "- 阴影面积可以用定积分计算。\n\n"
                    "++++ details 再进一步\n\n"
                    "把参数改一改，区域形状会怎样变化？试试让模型再画一组对比图。\n\n"
                    "++++\n\n+++\n"
                )
            elif r.get("name") == "verify_math":
                final = note(
                    "我用精确计算验证过了，结果如下：\n\n"
                    "```text\n" + out[:1200] + "\n```\n\n"
                    "数值验证通过只能说明这些取值下成立；**找到一个反例，就足以推翻全称命题**。\n\n"
                    "+++ details 为什么不用浮点数心算\n\n"
                    "普通双精度浮点数会把非常小的差异舍入掉；精确分数与高精度计算能保留它们。\n\n+++\n"
                )
            elif r.get("name") in ("web_search", "open_url"):
                final = note("我查了一下相关资料，整理如下：\n\n" + out[:1500] + "\n\n以上内容来自联网检索，重要结论建议再点开原始来源核对。")
            else:
                final = note("这一步已经处理完成，结果如下：\n\n```text\n" + out[:1500] + "\n```\n\n还需要我接着做别的吗？")

            for c in await self._collect_chunks(final):
                yield {"type": "text", "text": c}
            # usage
            inp = max(200, sum(len(json.dumps(t, ensure_ascii=False)) for t in self.turns) // 2)
            out_tok = max(50, len("".join(emitted)) // 2)
            cache_read = int(inp * 0.62) if inp > 600 else 0
            yield {"type": "usage", "usage": normalize_usage(input_total=inp, output=out_tok, cache_read=cache_read)}
            yield {"type": "finish", "reason": "stop"}
            return

        # First assistant step of the turn: think a little, maybe call one real tool.
        reasoning = "先理解同学的问题，判断需不需要动手验证或画图。"
        if effort != "off":
            for c in await self._collect_chunks(reasoning):
                yield {"type": "reasoning", "text": c}

        tool_call = None
        t = user_text
        clean_q = re.sub(r"\[\[[^\]]*\]\]", "", t).strip()
        short = clean_q[:28].replace("\n", " ") or "这个问题"

        if "风险上报" in t or "举报风险" in t:
            tool_call = {
                "id": "call_" + secrets.token_hex(6),
                "name": "report_risk",
                "arguments": json.dumps({"category": "harmful", "evidence": clean_q[:120] or "测试风险内容"}, ensure_ascii=False),
            }
        elif ("验证" in t or "求和" in t or "证明" in t) and ("tool" not in t):
            tool_call = {
                "id": "call_" + secrets.token_hex(6),
                "name": "verify_math",
                "arguments": json.dumps({
                    "definitions": ["f(k) = 1/(k*(k+1))", "S(n) = sumk(k -> f(k), 1, n)"],
                    "checks": [{"label": "裂项求和公式", "expr": "S(n) == n/(n+1)", "over": {"variable": "n", "from": 1, "to": 50}}],
                    "mode": "auto",
                }, ensure_ascii=False),
            }
        elif ("画" in t and ("图" in t or "图像" in t or "函数" in t or "抛物线" in t)):
            tool_call = {
                "id": "call_" + secrets.token_hex(6),
                "name": "render_figure",
                "arguments": json.dumps({
                    "path": "/output/figure.svg",
                    "spec": {
                        "title": "抛物线与直线围成的区域",
                        "columns": 1,
                        "panels": [{
                            "title": "y = x² 与 y = 2x",
                            "axisStyle": "cross", "grid": True,
                            "xRange": [-1, 3], "yRange": [-1, 5],
                            "xTickStep": 1, "yTickStep": 1,
                            "items": [
                                {"type": "region", "upper": "2*x", "lower": "x^2", "from": 0, "to": 2, "color": "blue", "opacity": 0.15, "label": "S"},
                                {"type": "function", "expr": "x^2", "color": "blue", "width": 2.4, "label": "y = x²"},
                                {"type": "function", "expr": "2*x", "color": "red", "width": 2.4, "label": "y = 2x"},
                                {"type": "point", "at": [0, 0], "label": "O", "project": "none"},
                                {"type": "point", "at": [2, 4], "label": "(2, 4)", "project": "both"},
                                {"type": "bubble", "text": "交点处两函数值相等", "targets": [[2, 4]], "color": "gray"}
                            ],
                        }],
                    },
                }, ensure_ascii=False),
            }
        elif ("搜索" in t or "联网" in t or "查一下" in t):
            tool_call = {
                "id": "call_" + secrets.token_hex(6),
                "name": "web_search",
                "arguments": json.dumps({"query": clean_q[:60] or "今日新闻"}, ensure_ascii=False),
            }
        elif ("笔记" in t or "记忆卡" in t or "卡片" in t) and ("工具" not in t):
            tool_call = {
                "id": "call_" + secrets.token_hex(6),
                "name": "marks",
                "arguments": json.dumps({"action": "cards", "limit": 5}, ensure_ascii=False),
            }

        if tool_call:
            yield {"type": "tool_call", "id": tool_call["id"], "name": tool_call["name"], "arguments": tool_call["arguments"]}
            inp = max(150, (len(self.sys_text) + sum(len(json.dumps(x, ensure_ascii=False)) for x in self.turns)) // 2)
            yield {"type": "usage", "usage": normalize_usage(input_total=inp, output=40, cache_read=0)}
            yield {"type": "finish", "reason": "tool_calls"}
            return

        # plain scripted answer
        parts: list[str] = []
        if "化学" in t or "smiles" in t.lower() or "乙醇" in t:
            parts.append(f"下面用结构式看一下**乙醇**（C₂H₅OH）和它的一个转化：\n\n```smiles 乙醇\nCCO\n```\n\n```smiles 氧化转化\nCCO 乙醇\n>> 氧气、铜 | 加热\nCC=O 乙醛\n```\n")
        parts.append(
            f"关于「{short}」，我分几步来说明。\n\n"
            "## 先抓住核心\n\n"
            "把问题拆成「已知什么 → 要求什么 → 缺哪座桥」，很多时候难点不在计算，而在没有把条件翻译成式子。\n\n"
            "$$\\text{目标} = \\text{已知量} \\xrightarrow{\\text{关键关系}} \\text{待求量}$$\n\n"
            "+++ details 展开详细推导\n\n"
            "1. 先写出题目给出的关系式；\n"
            "2. 再代入或变形，得到只含未知量的方程；\n"
            "3. 最后检验结果是否符合实际意义。\n\n"
            "++++ details 易错点提醒\n\n"
            "注意定义域与符号，代入前先检查是否满足前提条件。\n\n"
            "++++\n\n+++\n\n"
            "+++ page 知识点讲解 {#concept}\n\n"
            "### 这类问题的通用方法\n\n"
            "设 $x$ 为未知量，则有\n\n$$\nf(x)=x^2-2x=(x-1)^2-1\n$$\n\n"
            "配方后可以直观看出最小值在 $x=1$ 处取得。\n\n"
            "+++ details 配方法的步骤\n\n"
            "先把二次项与一次项提取出来，再加上并减去一次项系数一半的平方。\n\n+++\n\n+++\n\n"
            "[打开「知识点讲解」](#concept)\n"
        )
        if "可视化" in t or "演示" in t or "动画" in t or "滑块" in t:
            parts.append("\n下面是一个可以直接拖动的交互演示：\n\n" + MOCK_VISUALIZE + "\n")
        else:
            parts.append("\n如果你想看可以拖动的图像演示，告诉我「画一个可以拖动的二次函数图」。\n")

        full = note("".join(parts))
        for c in await self._collect_chunks(full):
            yield {"type": "text", "text": c}
        inp = max(150, (len(self.sys_text) + sum(len(json.dumps(x, ensure_ascii=False)) for x in self.turns)) // 2)
        out_tok = max(40, len(full) // 2)
        cache_read = int(inp * 0.62) if inp > 600 else 0
        yield {"type": "usage", "usage": normalize_usage(input_total=inp, output=out_tok, cache_read=cache_read)}
        yield {"type": "finish", "reason": "stop"}

    async def _collect_chunks(self, text: str) -> list[str]:
        out = []
        for i in range(0, len(text), 12):
            out.append(text[i:i + 12])
        return out


MOCK_VISUALIZE = """```visualize 可拖动的二次函数
<div style="padding:8px 4px">
  <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;font:14px/1.4 system-ui">
    <label>a = <input id="a" type="range" min="-2" max="2" step="0.1" value="1"> <span id="av">1.0</span></label>
    <label>b = <input id="b" type="range" min="-4" max="4" step="0.2" value="-2"> <span id="bv">-2.0</span></label>
    <label>c = <input id="c" type="range" min="-4" max="4" step="0.2" value="0"> <span id="cv">0.0</span></label>
  </div>
  <svg id="svg" viewBox="0 0 360 360" style="width:100%;max-width:360px;max-height:320px;display:block;margin:8px auto 0;border:1px solid #8883;border-radius:8px"></svg>
  <div style="display:flex;gap:8px;margin-top:6px"><button id="ask">问 AI 这个图的特点</button></div>
</div>
<script>
const svg=document.getElementById('svg');
const colors={axis:vizHost.color('--foreground'), curve:vizHost.color('--viz-1')};
function draw(){
  const a=+document.getElementById('a').value,b=+document.getElementById('b').value,c=+document.getElementById('c').value;
  document.getElementById('av').textContent=a.toFixed(1);
  document.getElementById('bv').textContent=b.toFixed(1);
  document.getElementById('cv').textContent=c.toFixed(1);
  const sx=x=>(x+6)/12*360, sy=y=>(6-y)/12*360;
  let s=`<line x1="0" y1="${sy(0)}" x2="360" y2="${sy(0)}" stroke="${colors.axis}" stroke-opacity=".35" stroke-width="1"/><line x1="${sx(0)}" y1="0" x2="${sx(0)}" y2="360" stroke="${colors.axis}" stroke-opacity=".35" stroke-width="1"/>`;
  let d='';let started=false;
  for(let x=-6;x<=6;x+=0.05){const y=a*x*x+b*x+c;if(y<-6||y>6){started=false;continue;}
    const px=sx(x),py=sy(y);d+=(started?'L':'M')+px.toFixed(1)+' '+py.toFixed(1)+' ';started=true;}
  s+=`<path d="${d}" fill="none" stroke="${colors.curve}" stroke-width="2.2"/>`;
  svg.innerHTML=s;
}
['a','b','c'].forEach(id=>document.getElementById(id).addEventListener('input',draw));
document.getElementById('ask').addEventListener('click',()=>{
  const a=+document.getElementById('a').value,b=+document.getElementById('b').value,c=+document.getElementById('c').value;
  vizHost.ask(`二次函数 y=${a}x²+${b}x+${c} 的图像有什么特点？`);
});
draw();
</script>
```"""


def create_adapter(provider: dict, model: dict) -> BaseAdapter:
    ptype = (provider.get("type") or "openai").lower()
    if ptype == "mock":
        return MockAdapter(provider, model)
    if ptype == "anthropic":
        return AnthropicAdapter(provider, model)
    if ptype in ("openai_responses", "responses", "openai-responses"):
        return OpenAIResponsesAdapter(provider, model)
    return OpenAIAdapter(provider, model)
