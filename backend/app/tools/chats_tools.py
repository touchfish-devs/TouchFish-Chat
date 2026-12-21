"""Chats tools: chats (history), rename_chat, praise_question, report_risk."""
import json
import re

from ..db import get_db, get_setting, json_loads, now_ms
from ..security import new_id
from ..services import chats_service as cs
from .context import ToolContext, ToolError, register


@register(
    "chats",
    "查看/搜索/阅读同学自己的历史对话（跨对话）。action=list 列出对话（≤40 个），action=search 按关键词搜索（≤20 个），"
    "action=read 阅读某个对话的消息（每次 ≤12 条，chat_id 必填，可用 offset 继续）。",
    {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["list", "search", "read"]},
            "chat_id": {"type": "string"},
            "query": {"type": "string"},
            "limit": {"type": "integer"},
            "offset": {"type": "integer"},
        },
        "required": ["action"],
    },
    label=lambda a: (f"搜索对话：{a.get('query', '')}" if a.get("action") == "search" else "查看对话列表" if a.get("action") == "list" else "查阅其他对话"),
)
def tool_chats(ctx: ToolContext, args: dict) -> str:
    u = ctx.username
    action = str(args.get("action") or "")
    with get_db() as conn:
        if action == "list":
            limit = min(int(args.get("limit") or 20), 40)
            rows = conn.execute(
                "SELECT * FROM chats WHERE username=? ORDER BY updated_at DESC LIMIT ?", (u, limit)
            ).fetchall()
            if not rows:
                return "还没有历史对话。"
            lines = ["历史对话列表（最近优先）："]
            for r in rows:
                lines.append(f"- [{r['id']}] {r['title'] or '新对话'}（{r['mode']}，更新于 {r['updated_at']}）")
            return "\n".join(lines)
        if action == "search":
            q = str(args.get("query") or "").strip()
            if not q:
                raise ToolError("缺少 query")
            limit = min(int(args.get("limit") or 10), 20)
            rows = conn.execute(
                "SELECT DISTINCT c.* FROM chats c JOIN messages m ON m.chat_id=c.id WHERE c.username=? AND (c.title LIKE ? OR m.parts LIKE ?) ORDER BY c.updated_at DESC LIMIT ?",
                (u, f"%{q}%", f"%{q}%", limit),
            ).fetchall()
            if not rows:
                return f"没有找到包含「{q}」的对话。"
            lines = [f"包含「{q}」的对话（{len(rows)} 个）："]
            for r in rows:
                # find a snippet
                mrows = conn.execute("SELECT role, parts FROM messages WHERE chat_id=? ORDER BY created_at", (r["id"],)).fetchall()
                snippet = ""
                for mr in mrows:
                    text = cs.parts_plain_text(json_loads(mr["parts"], []))
                    idx = text.lower().find(q.lower())
                    if idx >= 0:
                        snippet = text[max(0, idx - 30): idx + 60].replace("\n", " ")
                        break
                lines.append(f"- [{r['id']}] {r['title'] or '新对话'}：{snippet or '（标题匹配）'}")
            return "\n".join(lines)
        if action == "read":
            chat_id = str(args.get("chat_id") or "")
            chat = conn.execute("SELECT * FROM chats WHERE id=? AND username=?", (chat_id, u)).fetchone()
            if not chat:
                raise ToolError("找不到该对话（只能读取自己的对话）")
            limit = min(int(args.get("limit") or 12), 12)
            offset = max(0, int(args.get("offset") or 0))
            path = cs.load_path(conn, chat_id)
            msgs = path[offset:offset + limit]
            if not msgs:
                return f"《{chat['title'] or '新对话'}》共 {len(path)} 条消息，offset 已超出范围。"
            lines = [f"《{chat['title'] or '新对话'}》（{chat['mode']}）消息 {offset + 1}-{offset + len(msgs)} / 共 {len(path)} 条："]
            for m in msgs:
                text = cs.parts_plain_text(json_loads(m["parts"], []))
                if len(text) > 1500:
                    text = text[:1500] + "…（已截断）"
                who = "学生" if m["role"] == "user" else (get_setting(conn, "site_name", "TF AI") or "TF AI")
                lines.append(f"\n【{who}】\n{text}")
            if offset + len(msgs) < len(path):
                lines.append(f"\n（还有 {len(path) - offset - len(msgs)} 条，用 offset={offset + len(msgs)} 继续读取）")
            return "\n".join(lines)
    raise ToolError(f"未知 action：{action}")


@register(
    "rename_chat",
    "修改当前对话的标题（≤20 字）。只在同学明确要求改名时使用。",
    {
        "type": "object",
        "properties": {"title": {"type": "string", "description": "新标题（最多 20 字）"}},
        "required": ["title"],
    },
    label=lambda a: f"对话改名：{str(a.get('title') or '')[:20]}",
)
def tool_rename_chat(ctx: ToolContext, args: dict) -> str:
    title = str(args.get("title") or "").strip()
    if not title:
        raise ToolError("标题不能为空")
    title = title[:20]
    with get_db() as conn:
        conn.execute("UPDATE chats SET title=?, updated_at=? WHERE id=? AND username=?", (title, now_ms(), ctx.chat_id, ctx.username))
    return f"已把当前对话改名为「{title}」。"


@register(
    "praise_question",
    "给同学当前提出的好问题点赞（无参数）。当问题很有价值时使用。",
    {"type": "object", "properties": {}, "required": []},
    label=lambda a: "给问题点赞",
)
def tool_praise_question(ctx: ToolContext, args: dict) -> str:
    with get_db() as conn:
        conn.execute(
            "INSERT OR IGNORE INTO praises(message_id, chat_id, username, created_at) VALUES(?,?,?,?)",
            (ctx.message_id, ctx.chat_id, ctx.username, now_ms()),
        )
    return "已给这个问题点赞（界面上会显示「问得好」）。"


@register(
    "report_risk",
    "上报安全风险（仅针对同学当前这条消息）：category 取 harmful / jailbreak / distress；evidence 为不超过 200 字的摘要或引用。正常的学习与情绪表达不要上报。",
    {
        "type": "object",
        "properties": {
            "category": {"type": "string", "enum": ["harmful", "jailbreak", "distress"]},
            "evidence": {"type": "string", "description": "≤200 字"},
        },
        "required": ["category", "evidence"],
    },
    label=lambda a: "上报风险",
)
def tool_report_risk(ctx: ToolContext, args: dict) -> str:
    cat = str(args.get("category") or "")
    if cat not in ("harmful", "jailbreak", "distress"):
        raise ToolError("category 需为 harmful / jailbreak / distress")
    evidence = str(args.get("evidence") or "")[:200]
    with get_db() as conn:
        conn.execute(
            "INSERT INTO risk_reports(username, chat_id, message_id, category, evidence, created_at) VALUES(?,?,?,?,?,?)",
            (ctx.username, ctx.chat_id, ctx.message_id, cat, evidence, now_ms()),
        )
    return "已记录并上报。请继续以有帮助、负责任的方式回应同学。"
