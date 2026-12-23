"""Backend integration tests: tools, adapters, billing/registration/audit flows."""
import asyncio
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from io import BytesIO

sys.path.insert(0, r"D:\TFAI\backend")

import httpx
from app import config
from app.db import init_db
from app.services import providers
from app.tools import REGISTRY, execute, all_schemas, label_for
from app.tools.context import ToolContext, ToolError

init_db()
FAIL = []


def check(name, cond, extra=""):
    if cond:
        print("  PASS", name)
    else:
        print("  FAIL", name, extra)
        FAIL.append(name)


# ---------------------------------------------------------------------------
# 1. verify_math
# ---------------------------------------------------------------------------
print("== verify_math ==")
ctx = ToolContext(username="test_tools", chat_id="chat_test", message_id="m_test")
os.makedirs(config.WORKSPACE_DIR / "test_tools", exist_ok=True)
out, err = execute(ctx, "verify_math", {
    "definitions": ["a(n) = n == 1 ? 1 : 2*a(n-1)+1", "S(n) = sumk(k -> 1/(k*(k+1)), 1, n)"],
    "checks": [
        {"label": "裂项求和", "expr": "S(n) == n/(n+1)", "over": {"variable": "n", "from": 1, "to": 100}},
        {"label": "反例", "expr": "n^2+n+41 != 41^2", "over": {"variable": "n", "values": [40]}},
        {"label": "微小差", "expr": "1+1/10^50 > 1"},
        {"label": "递推通项", "expr": "a(10) == 2^10-1"},
    ],
    "mode": "auto",
})
check("verify_math passes", not err and "通过数量：100 / 100" in out and "exact" in out and "有失败" in out, out[:300])
check("verify_math catches failure", "有失败" in out and "n=40" in out, out[-300:])
out2, err2 = execute(ctx, "verify_math", {"definitions": ["f(x) = sqrt(x) + pi"], "checks": [{"label": "高精度", "expr": "f(2) > 4.55"}], "mode": "auto"})
check("verify_math high precision", not err2 and "64" in out2 and "OK" in out2, out2[:200])
out3, err3 = execute(ctx, "verify_math", {"definitions": ["f(x) = sqrt(x) + pi"], "checks": [{"label": "exact 失败", "expr": "f(2) > 4.55"}], "mode": "exact"})
check("verify_math exact-only reports", "无法精确计算" in out3 or err3, out3[:200])

# ---------------------------------------------------------------------------
# 2. render_figure
# ---------------------------------------------------------------------------
print("== render_figure ==")
out, err = execute(ctx, "render_figure", {
    "path": "/output/test_figure.svg",
    "spec": {
        "title": "测试图形", "columns": 1, "fontSize": 14,
        "panels": [{
            "title": "y=x^2 与 y=2x", "axisStyle": "cross", "grid": True,
            "xRange": [-1, 3], "yRange": [-1, 5], "xTickStep": 1, "yTickStep": 1,
            "items": [
                {"type": "region", "upper": "2*x", "lower": "x^2", "from": 0, "to": 2, "color": "blue", "opacity": 0.15, "label": "S"},
                {"type": "function", "expr": "x^2", "color": "blue", "width": 2.2, "label": "y=x²"},
                {"type": "line", "slope": 2, "intercept": 0, "color": "red", "label": "y=2x"},
                {"type": "segment", "from": [0, 0], "to": [2, 4], "color": "green"},
                {"type": "ray", "from": [1, 1], "through": [2, 2], "color": "purple"},
                {"type": "arrow", "from": [0, 0], "to": [1, 2], "color": "orange", "label": "v"},
                {"type": "polyline", "points": [[0, 0], [1, 1], [2, 1.5]], "arrows": True, "markers": True},
                {"type": "point", "at": [2, 4], "label": "(2, 4)", "project": "both", "xMark": "2", "yMark": "4"},
                {"type": "text", "at": [0.2, 4.3], "text": "交点 (2,4)", "halo": True},
                {"type": "bubble", "text": "这里相等", "targets": [[2, 4]], "color": "gray"},
                {"type": "cobweb", "expr": "sqrt(x+2)", "x0": 0.2, "steps": 6, "points": True, "arrows": True, "labelCount": 3},
            ],
        }],
    },
})
check("render_figure ok", not err and "SVG: /output/test_figure.svg" in out, out[:200])
svg = (config.WORKSPACE_DIR / "test_tools" / "output" / "test_figure.svg").read_text(encoding="utf-8")
check("svg has paths & text", svg.startswith("<svg") and "<path" in svg and "(2, 4)" in svg and "y=x²" in svg.replace("&#178;", "²") or "y=x" in svg)

# ---------------------------------------------------------------------------
# 3. check_document + export_document + count_words + write/read/edit/grep/find/list/delete
# ---------------------------------------------------------------------------
print("== docs ==")
from PIL import Image, ImageDraw

img = Image.new("RGB", (240, 120), (250, 250, 252))
d = ImageDraw.Draw(img)
d.rectangle([20, 20, 220, 100], outline=(37, 99, 235), width=3)
d.line([40, 80, 200, 40], fill=(220, 38, 38), width=3)
ws_root = config.WORKSPACE_DIR / "test_tools"
(ws_root / "assets").mkdir(parents=True, exist_ok=True)
(ws_root / "docs" / "assets").mkdir(parents=True, exist_ok=True)
img.save(ws_root / "assets" / "pic.png")
img.save(ws_root / "docs" / "assets" / "pic.png")

md = r"""# 测试讲义

## 一、公式

行内公式 $x^2 - 2x = (x-1)^2 - 1$ 与行列式。

$$
\sum_{k=1}^{n}\frac{1}{k(k+1)} = \frac{n}{n+1}
$$

+++ details 推导提示

先裂项，再相消。

+++

## 二、表格

| 项目 | 公式 |
| --- | --- |
| 恒等式 | $(a+b)^2 = a^2+2ab+b^2$ |

## 三、结构式

```smiles 乙醇
CCO
```

```smiles 氧化路线
CCO 乙醇
>> 氧气、铜 | 加热
CC=O 乙醛
```

## 四、图片

![示意图](assets/pic.png)

- 列表项一
- 列表项二

1. 第一步
2. 第二步

> 引用一段话。
"""
err = execute(ctx, "write", {"path": "/docs/讲义.md", "content": md})[1]
check("write file", not err)
out, err = execute(ctx, "check_document", {"path": "/docs/讲义.md"})
check("check_document ok", not err and "problems: 0" in out, out[:300])

bad = "标题\n\n行内 $x+1 没有闭合\n\n$$\n\\frac{1}{2\n$$\n\n| a | b |\n|---|---|\n| $|x|$ | 1 |\n\n![图](assets/nope.png)\n"
execute(ctx, "write", {"path": "/docs/bad.md", "content": bad})
out, err = execute(ctx, "check_document", {"path": "/docs/bad.md"})
check("check_document catches problems", "problems: 0" not in out and ("找不到" in out or "不成对" in out or "竖线" in out), out[:400])

out, err = execute(ctx, "export_document", {"path": "/docs/讲义.md", "format": "pdf", "layout": {"preset": "紧凑"}})
check("export pdf ok", not err and out.startswith("PDF: /output/exports/") and "页" in out.splitlines()[0], out[:300])
pdf_path = ws_root / "output" / "exports" / "讲义.pdf"
check("pdf exists & size", pdf_path.exists() and pdf_path.stat().st_size > 2000, str(pdf_path))

out, err = execute(ctx, "export_document", {"path": "/docs/讲义.md", "format": "zip"})
check("export zip ok", not err and out.startswith("ZIP: "), out[:150])
check("zip exists", (ws_root / "output" / "exports" / "讲义.zip").exists())

out, err = execute(ctx, "count_words", {"text": "Hello world 你好世界"})
check("count_words", "中文字符：4" in out and "英文单词：2" in out, out)

out, err = execute(ctx, "read", {"path": "/docs/讲义.md", "offset": 1, "limit": 3})
check("read lines", "1|# 测试讲义" in out, out[:100])
out, err = execute(ctx, "edit", {"path": "/docs/讲义.md", "old_string": "先裂项，再相消。", "new_string": "先裂项，再相消！（已修改）"})
check("edit file", not err and "已修改" in out, out)
out, err = execute(ctx, "grep", {"query": "已修改", "include": "*.md"})
check("grep", "讲义.md" in out, out[:200])
out, err = execute(ctx, "find", {"pattern": "**/*.svg"})
check("find svg", "test_figure.svg" in out, out[:200])
out, err = execute(ctx, "list", {"path": "/output"})
check("list", "test_figure.svg" in out, out[:200])

# ---------------------------------------------------------------------------
# 4. bash virtual
# ---------------------------------------------------------------------------
print("== bash ==")
out, err = execute(ctx, "bash", {"script": "ls /docs && echo '---' && cat /docs/bad.md | head -n 2 && wc -l /docs/讲义.md"})
check("bash basics", not err and "讲义.md" in out and "---" in out, out[:200])
out, err = execute(ctx, "bash", {"script": "python -c 'print(1)'"})
check("bash blocks arbitrary python", "不支持运行任意 Python" in out or "虚拟 Bash" in out, out[:120])
out, err = execute(ctx, "bash", {"script": "node scripts/check_md_math.js /docs/讲义.md"})
check("bash builtin md math", "problems: 0" in out, out[:150])
out, err = execute(ctx, "bash", {"script": "python scripts/check_model_essay.py /essay.md"})
check("bash writing builtin removed", "不支持运行任意 Python" in out, out[:150])

# ---------------------------------------------------------------------------
# 5. view_image
# ---------------------------------------------------------------------------
print("== view_image ==")
out, err = execute(ctx, "view_image", {"path": "/assets/pic.png", "left": 10, "right": 90, "top": 10, "bottom": 90, "rotate": 90, "enhance": True, "grid": True})
check("view_image", not err and "/output/view-" in out, out[:200])
out, err = execute(ctx, "view_image", {"path": "/missing.png"})
check("view_image missing errors", err, out[:100])

# ---------------------------------------------------------------------------
# 6. marks (notebook/memory)
# ---------------------------------------------------------------------------
print("== marks ==")
out, err = execute(ctx, "marks", {"action": "list"})
check("marks list empty", not err and ("没有符合" in out or "共" in out), out[:120])
from app import db
with db.get_db() as conn:
    from app.services import memory_service as ms
    hl = ms.create_highlight("test_tools", {"chatId": "chat_test", "messageId": "m_test", "text": "裂项求和是数列求和的常用方法", "before": "", "after": ""})
out, err = execute(ctx, "marks", {"action": "list"})
check("marks list highlight", hl["id"] in out and "裂项求和" in out, out[:200])
out, err = execute(ctx, "marks", {"action": "update", "id": hl["id"], "note": "重点：裂项后相消"})
check("marks update note", "已更新" in out, out)
out, err = execute(ctx, "marks", {"action": "tag", "id": hl["id"], "add_tags": ["数学", "数列"]})
check("marks add tags", "已更新" in out, out)
out, err = execute(ctx, "marks", {"action": "memory", "id": hl["id"], "into": "add"})
check("marks add memory", "加入" in out, out[:100])
out, err = execute(ctx, "marks", {"action": "card", "front": "裂项：1/(k(k+1)) = {{1/k - 1/(k+1)}}", "back": "裂项相消", "tags": ["数学"]})
check("marks create cloze card", "已创建 1 张卡片" in out, out[:150])
out, err = execute(ctx, "marks", {"action": "card", "question": "40^2+40+41 为什么不是质数？", "back": "=41^2"})
check("marks create question card", "已创建 1 张卡片" in out, out[:150])
out, err = execute(ctx, "marks", {"action": "cards", "limit": 5})
check("marks list cards", "共 3 张卡片" in out or "张卡片" in out, out[:200])
out, err = execute(ctx, "marks", {"action": "note", "title": "裂项笔记", "body": "# 裂项\n\n- 1/(k(k+1)) = 1/k - 1/(k+1)", "tags": ["数学"]})
check("marks create note", "已创建笔记" in out, out[:150])
out, err = execute(ctx, "marks", {"action": "notes"})
check("marks list notes", "裂项笔记" in out, out[:200])

# ---------------------------------------------------------------------------
# 7. chats tool / rename / praise
# ---------------------------------------------------------------------------
print("== chats tools ==")
from app.services import chats_service as cs
chat = cs.create_chat("test_tools", mode="general")
with db.get_db() as conn2:
    cs.insert_message(conn2, chat["id"], "test_tools", "user", [{"type": "text", "text": "勾股定理是什么"}], {}, None)
ctx2 = ToolContext(username="test_tools", chat_id=chat["id"], message_id="m_x")
out, err = execute(ctx2, "chats", {"action": "list"})
check("chats list", "历史对话" in out, out[:120])
out, err = execute(ctx2, "chats", {"action": "search", "query": "勾股"})
check("chats search", "勾股" in out, out[:200])
out, err = execute(ctx2, "rename_chat", {"title": "勾股定理复习"})
check("rename_chat", "已把当前对话改名" in out, out)
out, err = execute(ctx2, "praise_question", {})
check("praise_question", "点赞" in out, out)
out, err = execute(ctx2, "report_risk", {"category": "harmful", "evidence": "测试"})
check("report_risk", "已记录" in out, out)
out, err = execute(ctx2, "activate_skill", {"name": "math-explanation"})
check("activate_skill", "数学专项讲解" in out and "流程" in out, out[:150])
out, err = execute(ctx2, "activate_skill", {"name": "nope"})
check("activate_skill bad name", err, out[:80])

# ---------------------------------------------------------------------------
# 8. Adapters against local mock HTTP servers
# ---------------------------------------------------------------------------
# ---------------------------------------------------------------------------
# 7b. _history_to_wire must parse parts stored as JSON strings (load_path returns raw rows)
# ---------------------------------------------------------------------------
print("== history_to_wire ==")
from app.services import agent as agent_mod

_hl_adapter = providers.create_adapter({"id": "p_hist", "type": "mock"}, {"id": "demo", "upstream_name": "demo"})
_hist = [
    {"role": "user", "parts": json.dumps([{"type": "text", "text": "第一问：勾股定理"}], ensure_ascii=False)},
    {"role": "assistant", "parts": json.dumps([{"type": "text", "text": "第一答：a^2+b^2=c^2"}], ensure_ascii=False), "metadata": "{}"},
    {"role": "user", "parts": json.dumps([{"type": "text", "text": "第二问"}, {"type": "file", "path": "uploads/a.png", "filename": "a.png"}], ensure_ascii=False)},
]
agent_mod._history_to_wire(_hl_adapter, "u", _hist)
_turns = _hl_adapter.turns
check(
    "history parses JSON-string parts",
    len(_turns) == 3 and _turns[0]["text"] == "第一问：勾股定理" and _turns[1]["text"] == "第一答：a^2+b^2=c^2" and _turns[2]["text"] == "第二问" + chr(10) + "[附件：a.png]",
    str(_turns)[:300],
)

print("== title_text ==")
check(
    "title skips intent marker",
    cs.title_text([{"type": "text", "text": "[[intent:解题]]"}, {"type": "text", "text": "帮我看看这道二次函数题"}]) == "帮我看看这道二次函数题",
    repr(cs.title_text([{"type": "text", "text": "[[intent:解题]]"}, {"type": "text", "text": "帮我看看这道二次函数题"}])),
)
check("title empty when only markers", cs.title_text([{"type": "text", "text": "[[intent:解题]]"}]) == "")
check("title falls back to filename", cs.title_text([{"type": "text", "text": "[[steer]]"}, {"type": "file", "filename": "作业.png"}]) == "作业.png")

print("== adapters ==")

RECORDED = []


class MockHandler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        length = int(self.headers.get("content-length") or 0)
        body = json.loads(self.rfile.read(length).decode("utf-8"))
        RECORDED.append((self.path, body))
        if self.path.endswith("/v1/tools/search"):
            data = json.dumps({"results": [
                {"title": "结果标题", "url": "https://example.com/x", "snippet": "短摘要", "summary": "这是一个较长的摘要供模型阅读", "site_name": "Example 站", "date": "2026-01-02T00:00:00+00:00"},
            ]}, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if self.path.endswith("/v1/tools/fetch"):
            data = json.dumps({"title": "示例页面", "content": "# 标题" + chr(10) + chr(10) + "网页正文内容"}, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if self.path.endswith("/responses"):
            if body.get("model") == "strict-resp" and "reasoning" in body:
                data = json.dumps({"error": {"message": "Unrecognized request argument supplied: reasoning"}}).encode()
                self.send_response(400)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.end_headers()

            def rev(name, payload):
                payload = {"type": name, **payload}
                self.wfile.write(("event: " + name + "\ndata: " + json.dumps(payload, ensure_ascii=False) + "\n\n").encode("utf-8"))

            rev("response.created", {"response": {"id": "resp_1", "status": "in_progress"}})
            rev("response.reasoning_summary_text.delta", {"delta": "想一想"})
            rev("response.output_text.delta", {"delta": "你好"})
            rev("response.output_text.delta", {"delta": "世界"})
            rev("response.output_item.added", {"output_index": 1, "item": {"type": "function_call", "call_id": "call_r1", "name": "foo", "arguments": ""}})
            rev("response.function_call_arguments.delta", {"output_index": 1, "delta": '{"a":'})
            rev("response.function_call_arguments.delta", {"output_index": 1, "delta": "1}"})
            rev("response.output_item.done", {"output_index": 1, "item": {"type": "function_call", "call_id": "call_r1", "name": "foo", "arguments": '{"a":1}'}})
            rev("response.completed", {"response": {"status": "completed", "usage": {"input_tokens": 1000, "output_tokens": 25, "input_tokens_details": {"cached_tokens": 400}}}})
            return
        if self.path.endswith("/chat/completions"):
            if body.get("model") == "no-title-model" and body.get("title"):
                data = json.dumps({"error": {"message": "Unsupported field: title"}}).encode()
                self.send_response(400)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            if body.get("model") == "no-server-tools" and any(isinstance(t, dict) and t.get("type") == "deepseek_web_search" for t in body.get("tools") or []):
                data = json.dumps({"error": {"message": "tools: other tools cannot be used together with `deepseek_web_search` yet"}}).encode()
                self.send_response(400)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            if body.get("reasoning_effort") and body.get("model") == "strict-model":
                data = json.dumps({"error": {"message": "Unrecognized request argument supplied: reasoning_effort"}}).encode()
                self.send_response(400)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.end_headers()
            if body.get("model") == "deepseek-flash":
                chunks = [
                    {"choices": [{"delta": {"reasoning_content": "先想想"}}]},
                    {"choices": [{"delta": {}, "server_tool_event": {"type": "step_reasoning_done", "step": 0}}]},
                    {"choices": [{"delta": {}, "server_tool_event": {"type": "call_started", "step": 0, "call": {
                        "index": 0, "id": "srvtoolu_1", "type": "deepseek_web_search", "kind": "search",
                        "action": {"type": "search", "queries": ["今天天气"]}, "status": "pending"}}}]},
                    {"choices": [{"delta": {}, "server_tool_event": {"type": "call_completed", "step": 0, "call": {
                        "index": 0, "id": "srvtoolu_1", "type": "deepseek_web_search", "kind": "search",
                        "action": {"type": "search", "queries": ["今天天气"]}, "status": "completed",
                        "sources": [{"title": "天气站", "url": "https://example.com/w", "snippet": "今天晴"}]}}}]},
                    {"choices": [{"delta": {"content": "今天晴"}}]},
                    {"choices": [{"delta": {"title": "今天天气查询"}, "finish_reason": "stop"}], "usage": {"prompt_tokens": 50, "completion_tokens": 9}},
                ]
            else:
                chunks = [
                    {"choices": [{"delta": {"reasoning_content": "思考"}}]},
                    {"choices": [{"delta": {"content": "你好"}}]},
                    {"choices": [{"delta": {"content": "世界"}}]},
                    {"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "call_x", "type": "function", "function": {"name": "foo", "arguments": "{\"a\":"}}]}}]},
                    {"choices": [{"delta": {"tool_calls": [{"index": 0, "function": {"arguments": "1}"}}]}, "finish_reason": "tool_calls"}]},
                    {"choices": [], "usage": {"prompt_tokens": 1200, "completion_tokens": 34, "prompt_tokens_details": {"cached_tokens": 800}}},
                ]
            for c in chunks:
                self.wfile.write(("data: " + json.dumps(c, ensure_ascii=False) + "\n\n").encode("utf-8"))
            self.wfile.write(b"data: [DONE]\n\n")
        elif self.path.endswith("/messages"):
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.end_headers()

            def ev(name, payload):
                self.wfile.write(f"event: {name}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n".encode("utf-8"))

            ev("message_start", {"type": "message_start", "message": {"usage": {"input_tokens": 100, "cache_read_input_tokens": 500, "cache_creation_input_tokens": 200, "output_tokens": 1}}})
            ev("content_block_start", {"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": ""}})
            ev("content_block_delta", {"type": "content_block_delta", "index": 0, "delta": {"type": "thinking_delta", "thinking": "先想"}})
            ev("content_block_delta", {"type": "content_block_delta", "index": 0, "delta": {"type": "signature_delta", "signature": "sig"}})
            ev("content_block_stop", {"type": "content_block_stop", "index": 0})
            ev("content_block_start", {"type": "content_block_start", "index": 1, "content_block": {"type": "text", "text": ""}})
            ev("content_block_delta", {"type": "content_block_delta", "index": 1, "delta": {"type": "text_delta", "text": "你好"}})
            ev("content_block_stop", {"type": "content_block_stop", "index": 1})
            ev("content_block_start", {"type": "content_block_start", "index": 2, "content_block": {"type": "tool_use", "id": "toolu_1", "name": "foo", "input": {}}})
            ev("content_block_delta", {"type": "content_block_delta", "index": 2, "delta": {"type": "input_json_delta", "partial_json": "{\"a\": 1}"}})
            ev("content_block_stop", {"type": "content_block_stop", "index": 2})
            ev("message_delta", {"type": "message_delta", "delta": {"stop_reason": "tool_use"}, "usage": {"output_tokens": 42}})
            ev("message_stop", {"type": "message_stop"})


srv = HTTPServer(("127.0.0.1", 18901), MockHandler)
threading.Thread(target=srv.serve_forever, daemon=True).start()


async def test_openai():
    provider = {"id": "p1", "type": "openai", "base_url": "http://127.0.0.1:18901/v1", "api_key": "sk-test"}
    model = {"id": "m1", "upstream_name": "m1", "supports_reasoning": True}
    ad = providers.OpenAIAdapter(provider, model)
    ad.system("sys")
    ad.add_user("hi")
    evs = []
    async for ev in ad.stream([{"name": "foo", "description": "d", "parameters": {"type": "object"}}], "low"):
        evs.append(ev)
    types = [e["type"] for e in evs]
    check("openai text", "".join(e["text"] for e in evs if e["type"] == "text") == "你好世界", str(evs))
    check("openai reasoning", any(e["type"] == "reasoning" and e["text"] == "思考" for e in evs))
    tc = [e for e in evs if e["type"] == "tool_call"]
    check("openai tool_call", len(tc) == 1 and tc[0]["name"] == "foo" and json.loads(tc[0]["arguments"]) == {"a": 1}, str(tc))
    u = [e for e in evs if e["type"] == "usage"][0]["usage"]
    check("openai usage", u["input_tokens"] == 1200 and u["output_tokens"] == 34 and u["cache_read_tokens"] == 800 and u["cache_miss_tokens"] == 400, str(u))
    fin = [e for e in evs if e["type"] == "finish"][0]
    check("openai finish", fin["reason"] == "tool_calls")

    # fallback on 400 reasoning_effort
    model2 = {"id": "m2", "upstream_name": "strict-model", "supports_reasoning": True}
    ad2 = providers.OpenAIAdapter(provider, model2)
    ad2.system("s")
    ad2.add_user("hi")
    evs2 = []
    async for ev in ad2.stream([], "high"):
        evs2.append(ev)
    check("openai fallback without reasoning_effort", any(e["type"] == "text" for e in evs2), str(evs2)[:200])


async def test_anthropic():
    provider = {"id": "p2", "type": "anthropic", "base_url": "http://127.0.0.1:18901", "api_key": "sk-ant"}
    model = {"id": "claude-x", "upstream_name": "claude-x", "supports_reasoning": True}
    ad = providers.AnthropicAdapter(provider, model)
    ad.system("sys")
    ad.add_user("hi")
    evs = []
    async for ev in ad.stream([{"name": "foo", "description": "d", "parameters": {"type": "object"}}], "low"):
        evs.append(ev)
    check("anthropic text", any(e["type"] == "text" and e["text"] == "你好" for e in evs), str(evs)[:200])
    check("anthropic reasoning", any(e["type"] == "reasoning" and e["text"] == "先想" for e in evs))
    tc = [e for e in evs if e["type"] == "tool_call"]
    check("anthropic tool_call", len(tc) == 1 and tc[0]["name"] == "foo" and json.loads(tc[0]["arguments"]) == {"a": 1}, str(tc))
    u = [e for e in evs if e["type"] == "usage"][0]["usage"]
    check("anthropic usage", u["input_tokens"] == 800 and u["cache_read_tokens"] == 500 and u["cache_write_tokens"] == 200 and u["cache_miss_tokens"] == 300 and u["output_tokens"] == 42, str(u))
    check("anthropic pending thinking", len(ad._pending_thinking) == 1 and ad._pending_thinking[0]["signature"] == "sig")
    ad.add_assistant("你好", tc, "")
    last = ad.messages[-1]
    check("anthropic echoes thinking", last["content"][0]["type"] == "thinking" and last["content"][0]["signature"] == "sig", str(last)[:200])


async def test_deepseek_native():
    provider = {"id": "pds", "type": "openai", "base_url": "http://127.0.0.1:18901/deepseek/v1", "api_key": "sk-ds"}
    model = {"id": "ds", "upstream_name": "deepseek-flash", "supports_reasoning": True}
    ad = providers.OpenAIAdapter(provider, model)
    ad.native_web = True
    ad.want_title = True
    ad.system("sys")
    ad.add_user("北京今天天气")
    evs = []
    async for ev in ad.stream([{"name": "foo", "description": "d", "parameters": {"type": "object"}}], "high"):
        evs.append(ev)
    _p, sent = RECORDED[-1]
    tool_types = [t.get("type") for t in sent.get("tools") or [] if isinstance(t, dict)]
    check(
        "deepseek native adds server tools + title",
        "deepseek_web_search" in tool_types and "deepseek_read_url" in tool_types and sent.get("title") == {"enabled": True},
        str(sent)[:300],
    )
    check("deepseek reasoning_effort sent", sent.get("reasoning_effort") == "high", str(sent)[:200])
    st_evs = [e for e in evs if e["type"] == "server_tool"]
    check(
        "deepseek server_tool events",
        len(st_evs) == 2 and st_evs[0]["phase"] == "start" and st_evs[0]["label"].startswith("联网搜索")
        and st_evs[1]["phase"] == "done" and st_evs[1]["state"] == "output-available" and "天气站" in st_evs[1]["output"],
        str(st_evs)[:300],
    )
    titles = [e for e in evs if e["type"] == "title"]
    check("deepseek title event", len(titles) == 1 and titles[0]["title"] == "今天天气查询", str(titles))
    check("deepseek text", "".join(e["text"] for e in evs if e["type"] == "text") == "今天晴")

    ad2 = providers.OpenAIAdapter(provider, model)
    ad2.system("s")
    ad2.add_user("hi")
    evs2 = []
    async for ev in ad2.stream([], "off"):
        evs2.append(ev)
    _p, sent2 = RECORDED[-1]
    check(
        "deepseek effort off disables thinking",
        sent2.get("thinking") == {"type": "disabled"} and "reasoning_effort" not in sent2,
        str(sent2)[:300],
    )
    check("deepseek effort off still answers", any(e["type"] == "text" for e in evs2))

    m3 = {"id": "nt", "upstream_name": "no-title-model", "supports_reasoning": False}
    ad3 = providers.OpenAIAdapter(provider, m3)
    ad3.want_title = True
    ad3.system("s")
    ad3.add_user("hi")
    evs3 = []
    async for ev in ad3.stream([], "low"):
        evs3.append(ev)
    check(
        "deepseek fallback drops title",
        any(e["type"] == "text" for e in evs3) and "title" not in RECORDED[-1][1],
        str(RECORDED[-1][1])[:300],
    )

    m4 = {"id": "ns", "upstream_name": "no-server-tools", "supports_reasoning": False}
    ad4 = providers.OpenAIAdapter(provider, m4)
    ad4.native_web = True
    ad4.system("s")
    ad4.add_user("hi")
    evs4 = []
    async for ev in ad4.stream([], "low"):
        evs4.append(ev)
    tt4 = [t.get("type") for t in RECORDED[-1][1].get("tools") or [] if isinstance(t, dict)]
    check(
        "deepseek fallback drops server tools",
        any(e["type"] == "text" for e in evs4) and "deepseek_web_search" not in tt4,
        str(RECORDED[-1][1])[:300],
    )

    # non-DeepSeek provider + effort off: no reasoning_effort / thinking sent
    other = {"id": "po", "type": "openai", "base_url": "http://127.0.0.1:18901/v1", "api_key": "sk-o"}
    ad5 = providers.OpenAIAdapter(other, {"id": "m5", "upstream_name": "m5", "supports_reasoning": True})
    ad5.system("s")
    ad5.add_user("hi")
    async for _ev in ad5.stream([], "off"):
        pass
    _p, sent5 = RECORDED[-1]
    check("generic effort off omits reasoning_effort", "reasoning_effort" not in sent5 and "thinking" not in sent5, str(sent5)[:200])


async def test_anthropic_thinking_off():
    provider = {"id": "p2", "type": "anthropic", "base_url": "http://127.0.0.1:18901", "api_key": "sk-ant"}
    model = {"id": "claude-x", "upstream_name": "claude-x", "supports_reasoning": True}
    ad = providers.AnthropicAdapter(provider, model)
    ad.system("sys")
    ad.add_user("hi")
    async for _ev in ad.stream([], "off"):
        pass
    _p, sent = RECORDED[-1]
    check("anthropic effort off omits thinking", "thinking" not in sent and sent.get("temperature") == 0.7, str(sent)[:300])


async def test_openai_responses():
    provider = {"id": "pr", "type": "openai_responses", "base_url": "http://127.0.0.1:18901/v1", "api_key": "sk-r"}
    model = {"id": "mresp", "upstream_name": "gpt-resp", "supports_reasoning": True}
    ad = providers.create_adapter(provider, model)
    check("responses adapter selected", isinstance(ad, providers.OpenAIResponsesAdapter), type(ad).__name__)
    ad.system("sys prompt")
    ad.add_user("hi", [{"media_type": "image/png", "data": "AAAA"}])
    ad.add_assistant("前文", [{"id": "call_prev", "name": "foo", "arguments": '{"a":0}'}])
    ad.add_tool_results([{"tool_call_id": "call_prev", "output": "ok"}])
    evs = []
    async for ev in ad.stream([{"name": "foo", "description": "d", "parameters": {"type": "object"}}], "high"):
        evs.append(ev)
    path, sent = RECORDED[-1]
    check("responses url", path == "/v1/responses", path)
    check(
        "responses body instructions+reasoning+stream",
        sent.get("instructions") == "sys prompt" and sent.get("reasoning") == {"effort": "high"} and sent.get("stream") is True,
        str(sent)[:300],
    )
    tools_sent = sent.get("tools") or []
    check(
        "responses flat function tools",
        len(tools_sent) == 1 and tools_sent[0].get("type") == "function" and tools_sent[0].get("name") == "foo" and "function" not in tools_sent[0],
        str(tools_sent)[:200],
    )
    inp = sent.get("input") or []
    img = any(c.get("type") == "input_image" for it in inp if isinstance(it, dict) and it.get("role") == "user" for c in (it.get("content") or []))
    fc = any(isinstance(it, dict) and it.get("type") == "function_call" and it.get("call_id") == "call_prev" for it in inp)
    fco = any(isinstance(it, dict) and it.get("type") == "function_call_output" and it.get("call_id") == "call_prev" and it.get("output") == "ok" for it in inp)
    check("responses input items", img and fc and fco, str(inp)[:400])
    check("responses text", "".join(e["text"] for e in evs if e["type"] == "text") == "你好世界", str(evs)[:200])
    check("responses reasoning", any(e["type"] == "reasoning" and e["text"] == "想一想" for e in evs), str(evs)[:200])
    tc = [e for e in evs if e["type"] == "tool_call"]
    check("responses tool_call", len(tc) == 1 and tc[0]["id"] == "call_r1" and tc[0]["name"] == "foo" and json.loads(tc[0]["arguments"]) == {"a": 1}, str(tc))
    u = [e for e in evs if e["type"] == "usage"][0]["usage"]
    check("responses usage", u["input_tokens"] == 1000 and u["output_tokens"] == 25 and u["cache_read_tokens"] == 400 and u["cache_miss_tokens"] == 600, str(u))
    fin = [e for e in evs if e["type"] == "finish"][0]
    check("responses finish", fin["reason"] == "tool_calls", fin)
    check(
        "responses url normalization",
        providers._responses_url("http://h/v1") == "http://h/v1/responses"
        and providers._responses_url("http://h") == "http://h/v1/responses"
        and providers._responses_url("http://h/v1/responses") == "http://h/v1/responses",
        "urls",
    )

    # fallback drops reasoning when rejected
    m2 = {"id": "mresp2", "upstream_name": "strict-resp", "supports_reasoning": True}
    ad2 = providers.OpenAIResponsesAdapter(provider, m2)
    ad2.system("s")
    ad2.add_user("hi")
    evs2 = []
    async for ev in ad2.stream([], "high"):
        evs2.append(ev)
    _, sent2 = RECORDED[-1]
    check("responses fallback without reasoning", any(e["type"] == "text" for e in evs2) and "reasoning" not in sent2, str(sent2)[:200])


print("== deepseek search/fetch tools ==")
from app.db import get_db, now_ms, set_setting

with get_db() as conn:
    set_setting(conn, "deepseek_search_api_key", "sk-ds-test")
    set_setting(conn, "deepseek_search_base_url", "http://127.0.0.1:18901")
_wctx = ToolContext(username="test_tools", chat_id="c", message_id="m")
_wout, _werr = execute(_wctx, "web_search", {"query": "测试查询"})
check("web_search via DeepSeek Search API", (not _werr) and "结果标题" in _wout and "较长的摘要" in _wout and "Example 站" in _wout, _wout[:300])
_wout2, _werr2 = execute(_wctx, "open_url", {"url": "https://example.com/some-page"})
check("open_url via DeepSeek Fetch API", (not _werr2) and "示例页面" in _wout2 and "网页正文内容" in _wout2, _wout2[:300])
with get_db() as conn:
    set_setting(conn, "deepseek_search_api_key", "")
    set_setting(conn, "deepseek_search_base_url", "https://api.deepseek.com")

print("== private skills ==")
from app.security import hash_password
from app.tools import skills_tools as sk_tools

with get_db() as conn:
    set_setting(conn, "private_skills", json.dumps(["math-explanation"]))
check(
    "private skill helper",
    sk_tools.is_private_tool_call("activate_skill", {"name": "math-explanation"})
    and sk_tools.is_private_tool_call("read_skill_resource", {"name": "math-explanation", "path": "modeling.md"})
    and not sk_tools.is_private_tool_call("activate_skill", {"name": "oi-talk"})
    and not sk_tools.is_private_tool_call("render_figure", {"name": "math-explanation"}),
    "private helper checks",
)


class _FakeSkillAdapter(providers.BaseAdapter):
    def __init__(self, provider, model):
        super().__init__(provider, model)
        self.step = 0
        self.tool_outputs = []

    def system(self, text):
        pass

    def add_user(self, text, images=None):
        pass

    def add_assistant(self, text, tool_calls, reasoning=""):
        pass

    def add_tool_results(self, results):
        self.tool_outputs.extend(r.get("output") or "" for r in results)

    async def stream(self, tools, effort):
        self.step += 1
        if self.step == 1:
            yield {"type": "tool_call", "id": "call_sk1", "name": "activate_skill", "arguments": json.dumps({"name": "math-explanation"})}
            yield {"type": "usage", "usage": providers.normalize_usage(input_total=100, output=20)}
            yield {"type": "finish", "reason": "tool_calls"}
        else:
            yield {"type": "text", "text": "好的，已按私密技能处理。"}
            yield {"type": "usage", "usage": providers.normalize_usage(input_total=100, output=20)}
            yield {"type": "finish", "reason": "stop"}


async def test_private_skill_turn():
    with get_db() as conn:
        conn.execute(
            "INSERT OR IGNORE INTO users(username, password_hash, display_name, role, balance, email, email_verified, created_at) VALUES(?,?,?,?,?,?,?,?)",
            ("priv_tester", hash_password("password123"), "私密测试", "student", 5_000_000, "", 0, now_ms()),
        )
        user_row = dict(conn.execute("SELECT * FROM users WHERE username='priv_tester'").fetchone())
        model_row = dict(conn.execute("SELECT * FROM models WHERE id='demo'").fetchone())
        provider_row = dict(conn.execute("SELECT * FROM providers WHERE id=?", (model_row["provider_id"],)).fetchone())
    chat = cs.create_chat("priv_tester", mode="general")
    with get_db() as conn:
        umsg = cs.insert_message(conn, chat["id"], "priv_tester", "user", [{"type": "text", "text": "请讲讲这道题"}], {}, None)
    fake = _FakeSkillAdapter(provider_row, model_row)
    orig_create = providers.create_adapter
    providers.create_adapter = lambda p, m: fake
    events = []

    async def emit(ev):
        events.append(ev)

    try:
        await agent_mod.run_turn(
            user_row=user_row, chat=chat, user_message_row=umsg, assistant_id="m_priv_assist",
            model_row=model_row, provider_row=provider_row, effort="off", emit=emit, web_search=False,
        )
    finally:
        providers.create_adapter = orig_create
    tr = [e for e in events if e.get("type") == "tool-result"]
    check(
        "private skill tool-result redacted",
        len(tr) == 1 and tr[0]["toolName"] == "activate_skill" and tr[0]["output"] == "（私密技能：内容不对外展示）",
        str(tr)[:300],
    )
    check(
        "private skill model still receives content",
        bool(fake.tool_outputs) and "# 技能：数学讲解" in fake.tool_outputs[0],
        (fake.tool_outputs[0] if fake.tool_outputs else "")[:80],
    )
    with get_db() as conn:
        arow = conn.execute("SELECT parts FROM messages WHERE id='m_priv_assist'").fetchone()
        set_setting(conn, "private_skills", "[]")
    saved_parts = json.loads(arow["parts"]) if arow else []
    tparts = [p for p in saved_parts if p.get("type") == "tool"]
    check(
        "private skill saved part redacted",
        len(tparts) == 1 and tparts[0]["output"] == "（私密技能：内容不对外展示）",
        str(tparts)[:200],
    )


print("== tool names ==")
import re as _re

_tool_names = [t["name"] for t in all_schemas()]
check(
    "tool names have no dots (DeepSeek API safe)",
    all(_re.match(r"^[A-Za-z0-9_-]+$", n) for n in _tool_names) and "multi_tool_use.parallel" not in _tool_names,
    str(_tool_names)[:300],
)

asyncio.run(test_openai())
asyncio.run(test_openai_responses())
asyncio.run(test_anthropic())
asyncio.run(test_deepseek_native())
asyncio.run(test_anthropic_thinking_off())
asyncio.run(test_private_skill_turn())
srv.shutdown()

print()
print("TOTAL FAILURES:", len(FAIL), FAIL)
sys.exit(1 if FAIL else 0)
