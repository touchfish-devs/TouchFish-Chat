"""Agent loop: provider streaming, tool execution, usage accounting, persistence."""
import asyncio
import base64
import json
import time
from typing import Any, Awaitable, Callable, Optional

from .. import workspace as ws
from ..db import get_db, get_setting, json_loads, now_ms
from ..tools import all_schemas, execute_async, label_for
from ..tools.context import ToolContext
from ..tools.skills_tools import is_private_tool_call
from . import billing, chats_service as cs, providers
from .prompts import build_system_prompt

MAX_STEPS = None  # 不限制步数：模型可以连续调用工具直到完成
CANCEL_FLAGS: set[str] = set()
ACTIVE_CHATS: set[str] = set()
TOOL_OUTPUT_FOR_MODEL = 8000
WEB_TOOL_NAMES = ("web_search", "open_url")


class CancelledGeneration(Exception):
    pass


def _trim(s: str, n: int) -> str:
    s = str(s or "")
    if len(s) <= n:
        return s
    return s[:n] + f"\n…（已截断，共 {len(s)} 字符）"


def _extract_user_content(parts: list, username: str) -> tuple[str, list[dict], list[dict]]:
    text = cs.parts_plain_text(parts)
    images: list[dict] = []
    attachments: list[dict] = []
    pdf_notes: list[str] = []
    for p in parts or []:
        if not isinstance(p, dict) or p.get("type") != "file":
            continue
        attachments.append(p)
        mt = str(p.get("mediaType") or "")
        path = str(p.get("path") or "")
        if mt.startswith("image/") and path:
            try:
                full = ws.abs_path(username, path)
                data = full.read_bytes()
                if len(data) <= 8 * 1024 * 1024:
                    images.append({"media_type": mt, "data": base64.b64encode(data).decode()})
            except Exception:
                pass
        elif (mt == "application/pdf" or path.lower().endswith(".pdf")) and path:
            try:
                from pypdf import PdfReader

                full = ws.abs_path(username, path)
                reader = PdfReader(str(full))
                pages = reader.pages[:4]
                extract = "\n".join((pg.extract_text() or "") for pg in pages).strip()
                if extract:
                    pdf_notes.append(f"【PDF 附件「{p.get('filename') or path}」前 {len(pages)} 页文字摘录】\n{extract[:5000]}")
            except Exception:
                pass
    if pdf_notes:
        text = text + "\n\n" + "\n\n".join(pdf_notes)
    return text, images, attachments


def _history_to_wire(adapter: providers.BaseAdapter, username: str, messages: list[dict]) -> None:
    for m in messages:
        parts = m.get("parts") or []
        if isinstance(parts, str):
            parts = json_loads(parts, [])
        if not isinstance(parts, list):
            parts = []
        if m["role"] == "user":
            text = cs.parts_plain_text(parts)
            adapter.add_user(text or "（空消息）")
        else:
            texts: list[str] = []
            tools: list[dict] = []
            for p in parts:
                if not isinstance(p, dict):
                    continue
                if p.get("type") == "text":
                    t = str(p.get("text") or "")
                    if t.strip():
                        texts.append(t)
                elif p.get("type") == "tool":
                    if p.get("server"):
                        continue
                    tools.append(p)
            text = "\n".join(texts).strip()
            if not text and not tools:
                continue
            tcalls = [
                {"id": t.get("toolCallId") or "", "name": t.get("toolName") or "", "arguments": json.dumps(t.get("input") or {}, ensure_ascii=False)}
                for t in tools
            ]
            adapter.add_assistant(text, tcalls)
            if tools:
                results = []
                for t in tools:
                    out = t.get("output")
                    if not isinstance(out, str):
                        out = json.dumps(out, ensure_ascii=False)
                    results.append({
                        "tool_call_id": t.get("toolCallId") or "",
                        "name": t.get("toolName") or "",
                        "output": _trim(out, TOOL_OUTPUT_FOR_MODEL),
                        "is_error": t.get("state") == "output-error",
                    })
                adapter.add_tool_results(results)


def _gen_title(text: str) -> str:
    clean = " ".join((text or "").split())
    clean = clean.strip(" #*-\n\t")
    if not clean:
        return "新对话"
    return clean[:20]


def _save_assistant(
    username: str,
    chat_id: str,
    assistant_id: str,
    user_message_id: str,
    parts: list,
    metadata: dict,
    title: Optional[str],
) -> None:
    now = now_ms()
    metadata["finishedAt"] = now
    with get_db() as conn:
        exists = conn.execute("SELECT 1 FROM messages WHERE id=?", (assistant_id,)).fetchone()
        if exists:
            cs.update_message(conn, assistant_id, parts, metadata)
        else:
            cs.insert_message(conn, chat_id, username, "assistant", parts, metadata, user_message_id, msg_id=assistant_id)
        cs.touch_chat(conn, chat_id, leaf_id=assistant_id)
        if title:
            conn.execute("UPDATE chats SET title=? WHERE id=? AND (title IS NULL OR title='' OR title='新对话')", (title, chat_id))


async def run_turn(
    *,
    user_row: dict,
    chat: dict,
    user_message_row: dict,
    assistant_id: str,
    model_row: dict,
    provider_row: dict,
    effort: str,
    emit: Callable[[dict], Awaitable[None]],
    web_search: bool = True,
) -> None:
    username = user_row["username"]
    chat_id = chat["id"]
    user_message_id = user_message_row["id"]
    started_at = now_ms()
    parts: list[dict] = []
    totals = {
        "input_tokens": 0, "output_tokens": 0, "cache_read_tokens": 0, "cache_write_tokens": 0,
        "cache_miss_tokens": 0, "cost_micro": 0, "charged_micro": 0, "calls": 0,
    }
    metadata: dict[str, Any] = {
        "model": model_row["id"],
        "modelLabel": model_row.get("label") or model_row["id"],
        "effort": effort,
        "startedAt": started_at,
    }
    saved = False
    title_updates: dict[str, Any] = {"title": None}
    latest_balance: Optional[int] = None

    async def safe_emit(ev: dict) -> None:
        if assistant_id in CANCEL_FLAGS:
            raise CancelledGeneration()
        await emit(ev)

    def finalize():
        nonlocal saved
        if saved:
            return
        saved = True
        metadata["usage"] = {
            "inputTokens": totals["input_tokens"], "outputTokens": totals["output_tokens"],
            "cacheReadTokens": totals["cache_read_tokens"], "cacheWriteTokens": totals["cache_write_tokens"],
            "cacheMissTokens": totals["cache_miss_tokens"], "costMicro": totals["cost_micro"],
            "chargedMicro": totals["charged_micro"], "calls": totals["calls"],
        }
        for p in parts:
            if p.get("type") in ("text", "reasoning") and p.get("state") == "streaming":
                p["state"] = "done"
            if p.get("type") == "reasoning" and p.get("startedAt") and "endedAt" not in p:
                p["endedAt"] = now_ms()
            if p.get("type") == "tool" and p.get("state") == "running":
                p["state"] = "output-error"
                p.setdefault("output", "（已停止，未完成）")
        try:
            _save_assistant(username, chat_id, assistant_id, user_message_id, parts, metadata, title_updates["title"])
        except Exception:
            pass

    adapter = None
    ACTIVE_CHATS.add(chat_id)
    try:
        adapter = providers.create_adapter(provider_row, model_row)
        user_parts = user_message_row.get("parts") or []
        user_text, images, attachments = _extract_user_content(user_parts, username)
        with get_db() as conn:
            brand_name = get_setting(conn, "site_name", "TF AI") or "TF AI"
            native_setting = get_setting(conn, "deepseek_native_tools", "1") == "1"
        purl = str(provider_row.get("base_url") or "").lower()
        upstream = str(model_row.get("upstream_name") or model_row.get("id") or "").lower()
        ds_official = (provider_row.get("type") or "openai") == "openai" and "deepseek.com" in purl and "deepseek-flash" in upstream
        ds_native = native_setting and ds_official
        adapter.native_web = bool(ds_native and web_search)
        adapter.want_title = bool(ds_native and not chat.get("title"))
        sys_prompt = build_system_prompt(user_row, chat, user_message_id, "general", attachments, brand_name=brand_name, web_search=web_search)
        adapter.system(sys_prompt)
        with get_db() as conn:
            hist = cs.load_path(conn, chat_id, leaf_id=user_message_row.get("parent_id"))
        _history_to_wire(adapter, username, hist)
        adapter.add_user(user_text or "（空消息）", images)

        ctx = ToolContext(
            username=username, chat_id=chat_id, message_id=user_message_id, mode=chat.get("mode") or "general",
            extra={"provider": provider_row, "chat": chat},
        )
        tool_schemas = all_schemas()
        if not web_search:
            tool_schemas = [t for t in tool_schemas if t.get("name") not in WEB_TOOL_NAMES]
        allowed_tool_names = {t.get("name") for t in tool_schemas}
        charged = True  # 所有账号统一按余额扣费
        error_happened = False

        while True:
            reasoning_idx: Optional[int] = None
            text_idx: Optional[int] = None
            step_text: list[str] = []
            step_reasoning: list[str] = []
            tool_calls: list[dict] = []
            try:
                async for ev in adapter.stream(tool_schemas, effort):
                    if assistant_id in CANCEL_FLAGS:
                        raise CancelledGeneration()
                    etype = ev.get("type")
                    if etype == "reasoning":
                        if reasoning_idx is None:
                            parts.append({"type": "reasoning", "text": "", "state": "streaming", "startedAt": now_ms()})
                            reasoning_idx = len(parts) - 1
                        parts[reasoning_idx]["text"] += ev["text"]
                        step_reasoning.append(ev["text"])
                        await safe_emit({"type": "reasoning-delta", "delta": ev["text"]})
                    elif etype == "text":
                        if reasoning_idx is not None and "endedAt" not in parts[reasoning_idx]:
                            parts[reasoning_idx]["endedAt"] = now_ms()
                        if text_idx is None:
                            parts.append({"type": "text", "text": "", "state": "streaming"})
                            text_idx = len(parts) - 1
                        parts[text_idx]["text"] += ev["text"]
                        step_text.append(ev["text"])
                        await safe_emit({"type": "text-delta", "delta": ev["text"]})
                    elif etype == "tool_call":
                        if reasoning_idx is not None and "endedAt" not in parts[reasoning_idx]:
                            parts[reasoning_idx]["endedAt"] = now_ms()
                        tool_calls.append(ev)
                    elif etype == "server_tool":
                        phase = ev.get("phase")
                        call_id = str(ev.get("id") or "")
                        tname = str(ev.get("name") or "deepseek_web_search")
                        if phase == "start":
                            part = {
                                "type": "tool", "toolCallId": call_id, "toolName": tname,
                                "input": ev.get("input") or {}, "output": None, "state": "running",
                                "label": str(ev.get("label") or "联网搜索"), "startedAt": now_ms(), "server": True,
                            }
                            parts.append(part)
                            await safe_emit({
                                "type": "tool-start", "toolCallId": call_id, "toolName": tname,
                                "input": part["input"], "label": part["label"],
                            })
                        elif phase == "done":
                            out = ev.get("output")
                            if not isinstance(out, str):
                                out = json.dumps(out, ensure_ascii=False)
                            state = "output-error" if ev.get("state") == "output-error" else "output-available"
                            target = None
                            for p in reversed(parts):
                                if p.get("type") == "tool" and p.get("toolCallId") == call_id and p.get("server"):
                                    target = p
                                    break
                            if target is not None:
                                target["output"] = out
                                target["state"] = state
                                target["finishedAt"] = now_ms()
                                if state == "output-error":
                                    target["errorText"] = out[:500]
                            await safe_emit({
                                "type": "tool-result", "toolCallId": call_id, "toolName": tname,
                                "output": out, "state": state,
                                "label": (target or {}).get("label") or ev.get("label") or tname,
                                "errorText": out[:500] if state == "output-error" else None,
                            })
                    elif etype == "title":
                        t = str(ev.get("title") or "").strip()
                        if t and not title_updates["title"]:
                            title_updates["title"] = t[:40]
                    elif etype == "usage":
                        u = ev["usage"]
                        rec = await asyncio.to_thread(
                            billing.record_usage, username, chat_id, assistant_id, model_row, "chat", u, charged
                        )
                        totals["input_tokens"] += u.get("input_tokens", 0)
                        totals["output_tokens"] += u.get("output_tokens", 0)
                        totals["cache_read_tokens"] += u.get("cache_read_tokens", 0)
                        totals["cache_write_tokens"] += u.get("cache_write_tokens", 0)
                        totals["cache_miss_tokens"] += u.get("cache_miss_tokens", 0)
                        totals["cost_micro"] += rec["cost_micro"]
                        totals["charged_micro"] += rec["charged_micro"]
                        totals["calls"] += 1
                        latest_balance = rec["balance"]
                        await safe_emit({
                            "type": "usage",
                            "usage": {
                                "inputTokens": totals["input_tokens"], "outputTokens": totals["output_tokens"],
                                "cacheReadTokens": totals["cache_read_tokens"], "cacheWriteTokens": totals["cache_write_tokens"],
                                "cacheMissTokens": totals["cache_miss_tokens"], "costMicro": totals["cost_micro"],
                                "chargedMicro": totals["charged_micro"], "calls": totals["calls"],
                            },
                            "balance": rec["balance"],
                        })
                    # finish handled implicitly by generator end
            except CancelledGeneration:
                metadata["stopped"] = True
                finalize()
                await emit({"type": "done", "message": _live_message(assistant_id, parts, metadata), "usage": metadata.get("usage"), "balance": latest_balance, "stopped": True})
                return
            except providers.ProviderError as e:
                metadata["error"] = e.message
                error_happened = True
                finalize()
                await emit({"type": "error", "message": e.message})
                await emit({"type": "done", "message": _live_message(assistant_id, parts, metadata), "usage": metadata.get("usage"), "balance": latest_balance, "error": e.message})
                return
            except Exception as e:  # noqa: BLE001
                metadata["error"] = f"{type(e).__name__}: {e}"
                error_happened = True
                finalize()
                await emit({"type": "error", "message": f"生成失败：{type(e).__name__}: {e}"})
                await emit({"type": "done", "message": _live_message(assistant_id, parts, metadata), "usage": metadata.get("usage"), "balance": latest_balance, "error": metadata["error"]})
                return

            # mark streaming flags done for this step
            if reasoning_idx is not None:
                parts[reasoning_idx]["state"] = "done"
                parts[reasoning_idx].setdefault("endedAt", now_ms())
            if text_idx is not None:
                parts[text_idx]["state"] = "done"

            if not tool_calls:
                break

            step_text_str = "".join(step_text)
            step_reasoning_str = "".join(step_reasoning)
            adapter.add_assistant(step_text_str, tool_calls, step_reasoning_str)

            call_objs: list[dict] = []
            for c in tool_calls:
                name = c.get("name") or ""
                try:
                    args = json.loads(c.get("arguments") or "{}")
                    if not isinstance(args, dict):
                        raise ValueError("arguments 不是 JSON 对象")
                    parse_err = None
                except Exception as e:  # noqa: BLE001
                    args = {}
                    parse_err = f"工具参数解析失败：{e}"
                call_objs.append({"id": c.get("id") or ("call_" + assistant_id[:6]), "name": name, "args": args, "parse_err": parse_err})

            for co in call_objs:
                label = label_for(co["name"], co["args"])
                co["label"] = label
                part = {
                    "type": "tool", "toolCallId": co["id"], "toolName": co["name"], "input": co["args"],
                    "output": None, "state": "running", "label": label, "startedAt": now_ms(),
                }
                parts.append(part)
                co["part"] = part
                await safe_emit({"type": "tool-start", "toolCallId": co["id"], "toolName": co["name"], "input": co["args"], "label": label})

            async def run_call(co: dict) -> tuple[str, bool]:
                if co["parse_err"]:
                    return (co["parse_err"], True)
                if co["name"] not in allowed_tool_names:
                    return (f"工具不可用：{co['name']}（本轮未开放该工具）", True)
                return await execute_async(ctx, co["name"], co["args"])

            if len(call_objs) == 1:
                results = [await run_call(call_objs[0])]
            else:
                results = await asyncio.gather(*[run_call(co) for co in call_objs])

            wire_results = []
            for co, (output, is_error) in zip(call_objs, results):
                if not isinstance(output, str):
                    output = json.dumps(output, ensure_ascii=False)
                # 私密技能：完整内容只给模型，前端步骤里只显示占位文字、不能展开查看
                public_output = output
                if is_private_tool_call(co["name"], co["args"]):
                    public_output = "（私密技能：内容不对外展示）"
                co["part"]["output"] = public_output
                co["part"]["state"] = "output-error" if is_error else "output-available"
                co["part"]["finishedAt"] = now_ms()
                if is_error:
                    co["part"]["errorText"] = public_output[:500]
                await safe_emit({
                    "type": "tool-result", "toolCallId": co["id"], "toolName": co["name"],
                    "output": public_output, "state": co["part"]["state"], "label": co["label"],
                    "errorText": public_output[:500] if is_error else None,
                })
                wire_results.append({
                    "tool_call_id": co["id"], "name": co["name"],
                    "output": _trim(output, TOOL_OUTPUT_FOR_MODEL), "is_error": is_error,
                })
            adapter.add_tool_results(wire_results)

        # title from first user message (unless the model already named the chat)
        if not chat.get("title") and not title_updates["title"]:
            title_updates["title"] = _gen_title(cs.title_text(user_message_row.get("parts") or []))
        finalize()
        with get_db() as conn:
            chat_row = conn.execute("SELECT title FROM chats WHERE id=?", (chat_id,)).fetchone()
            bal_row = conn.execute("SELECT balance FROM users WHERE username=?", (username,)).fetchone()
        await emit({
            "type": "done",
            "message": _live_message(assistant_id, parts, metadata),
            "chat": {"id": chat_id, "title": chat_row["title"] if chat_row else ""},
            "usage": metadata.get("usage"),
            "balance": bal_row["balance"] if bal_row else latest_balance,
        })
    finally:
        CANCEL_FLAGS.discard(assistant_id)
        ACTIVE_CHATS.discard(chat_id)
        finalize()


def _live_message(assistant_id: str, parts: list, metadata: dict) -> dict:
    return {
        "id": assistant_id,
        "role": "assistant",
        "parts": parts,
        "metadata": dict(metadata),
        "parentId": None,
    }
