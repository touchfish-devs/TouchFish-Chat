"""Chat path / branching helpers."""
import json
import re
from typing import Optional

from ..db import get_db, json_loads, now_ms
from ..security import new_id

_MARKER_RE = re.compile(r"^\[\[(intent:[a-z]+|quote:\{[\s\S]*\}|layer:\{[\s\S]*\}|chat:\{[\s\S]*\}|steer)\]\]$")


def is_marker_text(t: str) -> bool:
    return bool(_MARKER_RE.match((t or "").strip()))


def parse_marker(t: str) -> Optional[dict]:
    s = (t or "").strip()
    if s == "[[steer]]":
        return {"type": "steer"}
    m = re.match(r"^\[\[(intent|quote|layer|chat):([\s\S]*)\]\]$", s)
    if not m:
        return None
    kind, body = m.group(1), m.group(2)
    if kind == "intent":
        return {"type": "intent", "value": body.strip()}
    try:
        return {"type": kind, "value": json.loads(body)}
    except Exception:
        return None


def parts_plain_text(parts: list, include_quotes: bool = True) -> str:
    out: list[str] = []
    for p in parts or []:
        if not isinstance(p, dict):
            continue
        t = p.get("type")
        if t == "text":
            text = str(p.get("text") or "")
            mk = parse_marker(text)
            if mk:
                if include_quotes and mk["type"] == "quote":
                    q = mk.get("value") or {}
                    qt = str(q.get("text") or "").strip()
                    if qt:
                        out.append(f"「引用：{qt[:300]}」" + (f"（评论：{q.get('comment')}）" if q.get("comment") else ""))
                    if isinstance(q.get("card"), dict):
                        c = q["card"]
                        out.append(f"（记忆卡：{c.get('front', '')} → {c.get('answer', '')}）")
                elif include_quotes and mk["type"] == "chat":
                    c = mk.get("value") or {}
                    out.append(f"（@其他对话：{c.get('title', '')}）")
                elif mk["type"] == "intent":
                    out.append(f"（本轮意图：{mk.get('value', '')}）")
                elif mk["type"] == "layer":
                    l = mk.get("value") or {}
                    out.append(f"（针对「{l.get('path', ['这一块'])[-1] if isinstance(l.get('path'), list) and l.get('path') else '这一块'}」{l.get('do', 'ask')}）")
                # steer marker ignored
                continue
            out.append(text)
        elif t == "file":
            out.append(f"[附件：{p.get('filename') or '文件'}]")
    return "\n".join(x for x in out if x).strip()


def title_text(parts: list) -> str:
    """用于自动生成对话标题的文本：只取真正的文字，跳过意图/引用等标记与附件。"""
    texts: list[str] = []
    files: list[str] = []
    for p in parts or []:
        if not isinstance(p, dict):
            continue
        if p.get("type") == "text":
            t = str(p.get("text") or "")
            if t.strip() and not parse_marker(t):
                texts.append(t)
        elif p.get("type") == "file":
            name = str(p.get("filename") or "").strip()
            if name:
                files.append(name)
    s = " ".join(" ".join(texts).split()).strip()
    if s:
        return s
    return files[0] if files else ""


def load_path(conn, chat_id: str, leaf_id: Optional[str] = None) -> list[dict]:
    if leaf_id is None:
        chat = conn.execute("SELECT leaf_id FROM chats WHERE id=?", (chat_id,)).fetchone()
        leaf_id = chat["leaf_id"] if chat else None
    msgs: list[dict] = []
    seen: set[str] = set()
    cur = leaf_id
    while cur and cur not in seen:
        seen.add(cur)
        row = conn.execute("SELECT * FROM messages WHERE id=? AND chat_id=?", (cur, chat_id)).fetchone()
        if not row:
            break
        msgs.append({k: row[k] for k in row.keys()})
        cur = row["parent_id"]
    if not msgs and leaf_id is None:
        rows = conn.execute("SELECT * FROM messages WHERE chat_id=? ORDER BY created_at, seq", (chat_id,)).fetchall()
        msgs = [{k: r[k] for k in r.keys()} for r in rows]
    msgs.reverse()
    return msgs


def msg_dict(row: dict, praised: bool = False, feedback: Optional[str] = None) -> dict:
    md = json_loads(row.get("metadata"), {})
    if praised:
        md["praised"] = True
    if feedback in ("up", "down"):
        md["feedback"] = feedback
    return {
        "id": row["id"],
        "role": row["role"],
        "parts": json_loads(row.get("parts"), []),
        "metadata": md,
        "parentId": row.get("parent_id"),
        "createdAt": row["created_at"],
    }


def chat_public(row) -> dict:
    return {
        "id": row["id"],
        "title": row["title"],
        "mode": row["mode"],
        "groupId": row["group_id"],
        "doneAt": row["done_at"],
        "model": row["model"],
        "effort": row["effort"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def branches_for_path(conn, chat_id: str, path: list[dict]) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for m in path:
        if m["role"] != "user":
            continue
        if m["parent_id"] is None:
            sibs = conn.execute(
                "SELECT id FROM messages WHERE chat_id=? AND role='user' AND parent_id IS NULL ORDER BY created_at, seq",
                (chat_id,),
            ).fetchall()
        else:
            sibs = conn.execute(
                "SELECT id FROM messages WHERE chat_id=? AND role='user' AND parent_id=? ORDER BY created_at, seq",
                (chat_id, m["parent_id"]),
            ).fetchall()
        ids = [s["id"] for s in sibs]
        if m["id"] not in ids:
            ids.append(m["id"])
        out[m["id"]] = ids
    return out


def get_chat_detail(username: str, chat_id: str, with_usage: bool = True) -> dict:
    from .billing import usage_totals_for_chat

    with get_db() as conn:
        chat = conn.execute("SELECT * FROM chats WHERE id=? AND username=?", (chat_id, username)).fetchone()
        if not chat:
            raise ValueError("找不到该对话")
        path = load_path(conn, chat_id)
        branches = branches_for_path(conn, chat_id, path)
        praised_ids = {r["message_id"] for r in conn.execute("SELECT message_id FROM praises WHERE chat_id=?", (chat_id,)).fetchall()}
        feedback_map = {r["message_id"]: r["rating"] for r in conn.execute("SELECT message_id, rating FROM message_feedback WHERE chat_id=?", (chat_id,)).fetchall()}
        messages = [msg_dict(m, praised=(m["id"] in praised_ids), feedback=feedback_map.get(m["id"])) for m in path]
        detail = {"chat": chat_public(chat), "messages": messages, "branches": branches}
        if with_usage:
            detail["usage"] = usage_totals_for_chat(chat_id)
        return detail


def create_chat(username: str, mode: str = "general", title: str = "", group_id: Optional[str] = None) -> dict:
    cid = "c_" + new_id()
    now = now_ms()
    with get_db() as conn:
        conn.execute(
            "INSERT INTO chats(id, username, title, mode, group_id, model, effort, leaf_id, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (cid, username, title, "general", group_id, "", "", None, now, now),
        )
        row = conn.execute("SELECT * FROM chats WHERE id=?", (cid,)).fetchone()
        return chat_public(row)


def insert_message(conn, chat_id: str, username: str, role: str, parts: list, metadata: dict, parent_id: Optional[str], msg_id: Optional[str] = None) -> dict:
    mid = msg_id or ("m_" + new_id())
    now = now_ms()
    seq_row = conn.execute("SELECT COALESCE(MAX(seq),0)+1 AS s FROM messages WHERE chat_id=?", (chat_id,)).fetchone()
    conn.execute(
        "INSERT INTO messages(id, chat_id, username, role, parts, metadata, parent_id, created_at, seq) VALUES(?,?,?,?,?,?,?,?,?)",
        (mid, chat_id, username, role, json.dumps(parts, ensure_ascii=False), json.dumps(metadata, ensure_ascii=False), parent_id, now, seq_row["s"]),
    )
    return {"id": mid, "role": role, "parts": parts, "metadata": metadata, "parentId": parent_id, "createdAt": now}


def update_message(conn, msg_id: str, parts: list, metadata: dict) -> None:
    conn.execute("UPDATE messages SET parts=?, metadata=? WHERE id=?", (json.dumps(parts, ensure_ascii=False), json.dumps(metadata, ensure_ascii=False), msg_id))


def touch_chat(conn, chat_id: str, leaf_id: Optional[str] = None, model: Optional[str] = None, effort: Optional[str] = None) -> None:
    sets = ["updated_at=?"]
    vals: list = [now_ms()]
    if leaf_id is not None:
        sets.append("leaf_id=?")
        vals.append(leaf_id)
    if model is not None:
        sets.append("model=?")
        vals.append(model)
    if effort is not None:
        sets.append("effort=?")
        vals.append(effort)
    vals.append(chat_id)
    conn.execute(f"UPDATE chats SET {', '.join(sets)} WHERE id=?", vals)
