import asyncio
import json

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

from .. import config
from ..db import get_db, json_loads, now_ms
from ..deps import (
    ApiError, get_current_user, get_modes, get_user_models, resolve_chat_model, resolve_effort,
)
from ..security import new_id
from ..services import agent, chats_service as cs
from ..services.billing import usage_totals_for_chat

router = APIRouter()


def _sse(payload: dict) -> str:
    etype = payload.get("type") or "message"
    return f"event: {etype}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


@router.get("/api/models")
async def models(request: Request):
    get_current_user(request)
    with get_db() as conn:
        ms = get_user_models(conn)
        return {"models": ms, "modes": get_modes(conn, ms)}


@router.get("/api/chats")
async def list_chats(request: Request):
    user = get_current_user(request)
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM chats WHERE username=? ORDER BY updated_at DESC", (user["username"],)).fetchall()
        chats = []
        for r in rows:
            d = cs.chat_public(r)
            d["working"] = r["id"] in agent.ACTIVE_CHATS
            chats.append(d)
        grows = conn.execute("SELECT * FROM groups WHERE username=? ORDER BY created_at", (user["username"],)).fetchall()
        groups = [
            {"id": g["id"], "title": g["title"], "collapsed": bool(g["collapsed"]), "isProject": bool(g["is_project"]), "projectNotes": g["project_notes"]}
            for g in grows
        ]
        return {"chats": chats, "groups": groups}


@router.post("/api/chats")
async def create_chat(request: Request):
    user = get_current_user(request)
    body = await request.json()
    mode = "general"
    group_id = body.get("groupId")
    with get_db() as conn:
        if group_id and not conn.execute("SELECT 1 FROM groups WHERE id=? AND username=?", (group_id, user["username"])).fetchone():
            group_id = None
    chat = cs.create_chat(user["username"], mode=mode, group_id=group_id or None)
    return chat


@router.get("/api/chats/search")
async def search_chats(request: Request, q: str = ""):
    user = get_current_user(request)
    query = (q or "").strip()
    if not query:
        return {"hits": [], "pending": 0}
    like = f"%{query}%"
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM chats WHERE username=? AND (title LIKE ? OR id IN (SELECT chat_id FROM messages WHERE username=? AND parts LIKE ?)) ORDER BY updated_at DESC LIMIT 30",
            (user["username"], like, user["username"], like),
        ).fetchall()
        hits = []
        for r in rows:
            d = cs.chat_public(r)
            d["working"] = r["id"] in agent.ACTIVE_CHATS
            snippet = None
            if query.lower() not in (r["title"] or "").lower():
                mrows = conn.execute("SELECT role, parts FROM messages WHERE chat_id=? ORDER BY created_at", (r["id"],)).fetchall()
                for mr in mrows:
                    text = cs.parts_plain_text(json_loads(mr["parts"], []))
                    idx = text.lower().find(query.lower())
                    if idx >= 0:
                        snippet = {"role": mr["role"], "text": text[max(0, idx - 16): idx + 48]}
                        break
            if snippet:
                d["snippet"] = snippet
            hits.append(d)
        return {"hits": hits, "pending": 0}


@router.get("/api/chats/{chat_id}")
async def get_chat(chat_id: str, request: Request):
    user = get_current_user(request)
    try:
        detail = cs.get_chat_detail(user["username"], chat_id)
    except ValueError:
        raise ApiError(404, "找不到该对话")
    detail["chat"]["working"] = chat_id in agent.ACTIVE_CHATS
    return detail


@router.patch("/api/chats/{chat_id}")
async def patch_chat(chat_id: str, request: Request):
    user = get_current_user(request)
    body = await request.json()
    with get_db() as conn:
        row = conn.execute("SELECT * FROM chats WHERE id=? AND username=?", (chat_id, user["username"])).fetchone()
        if not row:
            raise ApiError(404, "找不到该对话")
        sets: list[str] = []
        vals: list = []
        if "title" in body:
            title = str(body.get("title") or "").strip()[:40]
            if not title:
                raise ApiError(400, "标题不能为空")
            sets.append("title=?")
            vals.append(title)
        if "done" in body:
            sets.append("done_at=?")
            vals.append(now_ms() if body.get("done") else None)
        if "groupId" in body:
            gid = body.get("groupId")
            if gid and not conn.execute("SELECT 1 FROM groups WHERE id=? AND username=?", (gid, user["username"])).fetchone():
                gid = None
            sets.append("group_id=?")
            vals.append(gid)
        if "model" in body:
            sets.append("model=?")
            vals.append(str(body.get("model") or ""))
        if "effort" in body:
            eff = str(body.get("effort") or "")
            if eff and eff not in config.EFFORTS:
                raise ApiError(400, "推理强度不合法")
            sets.append("effort=?")
            vals.append(eff)
        if sets:
            sets.append("updated_at=?")
            vals.append(now_ms())
            vals.extend([chat_id, user["username"]])
            conn.execute(f"UPDATE chats SET {', '.join(sets)} WHERE id=? AND username=?", vals)
        row = conn.execute("SELECT * FROM chats WHERE id=?", (chat_id,)).fetchone()
        d = cs.chat_public(row)
        d["working"] = chat_id in agent.ACTIVE_CHATS
        return d


@router.delete("/api/chats/{chat_id}")
async def delete_chat(chat_id: str, request: Request):
    user = get_current_user(request)
    if chat_id in agent.ACTIVE_CHATS:
        raise ApiError(409, "有对话正在回复，暂不可删除")
    with get_db() as conn:
        row = conn.execute("SELECT 1 FROM chats WHERE id=? AND username=?", (chat_id, user["username"])).fetchone()
        if not row:
            raise ApiError(404, "找不到该对话")
        conn.execute("DELETE FROM messages WHERE chat_id=?", (chat_id,))
        conn.execute("DELETE FROM chats WHERE id=?", (chat_id,))
    return {"ok": True}


@router.post("/api/chats/{chat_id}/switch")
async def switch_branch(chat_id: str, request: Request):
    user = get_current_user(request)
    body = await request.json()
    message_id = str(body.get("messageId") or "")
    with get_db() as conn:
        chat = conn.execute("SELECT * FROM chats WHERE id=? AND username=?", (chat_id, user["username"])).fetchone()
        if not chat:
            raise ApiError(404, "找不到该对话")
        msg = conn.execute("SELECT * FROM messages WHERE id=? AND chat_id=? AND role='user'", (message_id, chat_id)).fetchone()
        if not msg:
            raise ApiError(404, "找不到这个版本")
        # pick latest assistant child of this user message, else the user message itself
        child = conn.execute(
            "SELECT * FROM messages WHERE chat_id=? AND parent_id=? AND role='assistant' ORDER BY created_at DESC, seq DESC LIMIT 1",
            (chat_id, message_id),
        ).fetchone()
        leaf = child["id"] if child else message_id
        cs.touch_chat(conn, chat_id, leaf_id=leaf)
    detail = cs.get_chat_detail(user["username"], chat_id)
    detail["chat"]["working"] = chat_id in agent.ACTIVE_CHATS
    return detail


@router.post("/api/chats/{chat_id}/stop")
async def stop_chat(chat_id: str, request: Request):
    user = get_current_user(request)
    body = await request.json()
    message_id = str(body.get("messageId") or "")
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM chats WHERE id=? AND username=?", (chat_id, user["username"])).fetchone():
            raise ApiError(404, "找不到该对话")
    if message_id:
        agent.CANCEL_FLAGS.add(message_id)
    return {"ok": True}


@router.get("/api/chats/{chat_id}/usage")
async def chat_usage(chat_id: str, request: Request):
    user = get_current_user(request)
    with get_db() as conn:
        chat = conn.execute("SELECT * FROM chats WHERE id=? AND username=?", (chat_id, user["username"])).fetchone()
        if not chat:
            raise ApiError(404, "找不到该对话")
        rows = conn.execute(
            "SELECT * FROM usage_events WHERE chat_id=? AND username=? ORDER BY created_at, id",
            (chat_id, user["username"]),
        ).fetchall()
        msg_rows = {r["id"]: r for r in conn.execute("SELECT * FROM messages WHERE chat_id=?", (chat_id,)).fetchall()}
        by_msg: dict[str, dict] = {}
        events: list[dict] = []
        for r in rows:
            ev = {
                "id": r["id"], "messageId": r["message_id"], "modelId": r["model_id"], "kind": r["kind"],
                "inputTokens": r["input_tokens"], "outputTokens": r["output_tokens"],
                "cacheReadTokens": r["cache_read_tokens"], "cacheWriteTokens": r["cache_write_tokens"],
                "cacheMissTokens": r["cache_miss_tokens"], "costMicro": r["cost_micro"],
                "chargedMicro": r["charged"], "day": r["day"], "createdAt": r["created_at"],
            }
            events.append(ev)
            mid = r["message_id"] or ""
            slot = by_msg.setdefault(mid, {
                "messageId": mid, "role": "assistant", "preview": "", "createdAt": r["created_at"],
                "inputTokens": 0, "outputTokens": 0, "cacheReadTokens": 0, "cacheWriteTokens": 0,
                "cacheMissTokens": 0, "costMicro": 0, "chargedMicro": 0, "calls": [],
            })
            slot["inputTokens"] += r["input_tokens"]
            slot["outputTokens"] += r["output_tokens"]
            slot["cacheReadTokens"] += r["cache_read_tokens"]
            slot["cacheWriteTokens"] += r["cache_write_tokens"]
            slot["cacheMissTokens"] += r["cache_miss_tokens"]
            slot["costMicro"] += r["cost_micro"]
            slot["chargedMicro"] += r["charged"]
            slot["calls"].append(ev)
            mr = msg_rows.get(mid)
            if mr:
                parts = json_loads(mr["parts"], [])
                text = cs.parts_plain_text(parts)
                slot["preview"] = text[:60]
                slot["role"] = mr["role"]
            elif not slot["preview"]:
                slot["preview"] = "（已删除的消息）"
        # ensure ordering by message time
        messages_out = sorted(by_msg.values(), key=lambda x: x["createdAt"])
        return {"chat": cs.chat_public(chat), "totals": usage_totals_for_chat(chat_id), "messages": messages_out, "events": events}


@router.post("/api/messages/{message_id}/feedback")
async def message_feedback(message_id: str, request: Request):
    user = get_current_user(request)
    body = await request.json()
    rating = body.get("rating")
    if rating in ("", None):
        rating = None
    elif rating not in ("up", "down"):
        raise ApiError(400, "评价类型不合法")
    with get_db() as conn:
        row = conn.execute(
            "SELECT m.* FROM messages m JOIN chats c ON c.id=m.chat_id WHERE m.id=? AND c.username=?",
            (message_id, user["username"]),
        ).fetchone()
        if not row:
            raise ApiError(404, "找不到该消息")
        if row["role"] != "assistant":
            raise ApiError(400, "只能对回答进行评价")
        now = now_ms()
        if rating:
            conn.execute(
                "INSERT INTO message_feedback(message_id, chat_id, username, rating, created_at, updated_at) VALUES(?,?,?,?,?,?) "
                "ON CONFLICT(message_id) DO UPDATE SET rating=excluded.rating, updated_at=excluded.updated_at",
                (message_id, row["chat_id"], user["username"], rating, now, now),
            )
        else:
            conn.execute("DELETE FROM message_feedback WHERE message_id=?", (message_id,))
    return {"ok": True, "rating": rating}


@router.post("/api/chats/{chat_id}/messages")
async def post_message(chat_id: str, request: Request):
    user = get_current_user(request)
    body = await request.json()
    parts = body.get("parts")
    if not isinstance(parts, list) or not parts:
        raise ApiError(400, "消息内容不能为空")
    # sanitize parts
    clean_parts: list[dict] = []
    for p in parts[:80]:
        if not isinstance(p, dict):
            continue
        t = p.get("type")
        if t == "text":
            text = str(p.get("text") or "")
            if not text:
                continue
            clean_parts.append({"type": "text", "text": text[:50000]})
        elif t == "file":
            path = str(p.get("path") or "")[:500]
            if not path:
                continue
            clean_parts.append({
                "type": "file", "path": path, "filename": str(p.get("filename") or path.rsplit("/", 1)[-1])[:200],
                "mediaType": str(p.get("mediaType") or "")[:100], "url": str(p.get("url") or "")[:500],
            })
    if not clean_parts:
        raise ApiError(400, "消息内容不能为空")

    username = user["username"]
    with get_db() as conn:
        chat_row = conn.execute("SELECT * FROM chats WHERE id=? AND username=?", (chat_id, username)).fetchone()
        if not chat_row:
            raise ApiError(404, "找不到该对话")
        chat = {k: chat_row[k] for k in chat_row.keys()}
        mode = chat.get("mode") or "general"
        model_row = resolve_chat_model(conn, chat, body.get("model"), mode)
        effort = resolve_effort(conn, chat, model_row, body.get("effort"), mode)
        web_search = body.get("webSearch", True) is not False
        provider_row = conn.execute("SELECT * FROM providers WHERE id=?", (model_row["provider_id"],)).fetchone()
        if not provider_row:
            raise ApiError(503, "模型接口配置不存在，请联系管理员")
        provider_row = {k: provider_row[k] for k in provider_row.keys()}
        if user["balance"] <= 0:
            raise ApiError(402, "余额已用完，请联系管理员调整余额后再使用", code="balance")

        edit_of = body.get("editOf")
        parent_id: str | None
        if edit_of:
            orig = conn.execute("SELECT * FROM messages WHERE id=? AND chat_id=? AND role='user'", (str(edit_of), chat_id)).fetchone()
            if not orig:
                raise ApiError(404, "找不到要修改的消息")
            parent_id = orig["parent_id"]
        else:
            parent_id = chat.get("leaf_id")
            if parent_id and not conn.execute("SELECT 1 FROM messages WHERE id=?", (parent_id,)).fetchone():
                parent_id = None

        user_msg_id = str(body.get("id") or ("m_" + new_id()))[:64]
        if conn.execute("SELECT 1 FROM messages WHERE id=?", (user_msg_id,)).fetchone():
            user_msg_id = "m_" + new_id()
        # optimistic steer flag into metadata
        is_steer = any(isinstance(p, dict) and p.get("type") == "text" and str(p.get("text") or "").strip() == "[[steer]]" for p in clean_parts)
        user_meta = {"startedAt": now_ms()}
        if is_steer:
            user_meta["steer"] = True
        user_msg = cs.insert_message(conn, chat_id, username, "user", clean_parts, user_meta, parent_id, msg_id=user_msg_id)
        cs.touch_chat(conn, chat_id, leaf_id=user_msg_id, model=body.get("model") or None, effort=body.get("effort") or None)
        if chat.get("done_at"):
            conn.execute("UPDATE chats SET done_at=NULL WHERE id=?", (chat_id,))
        if not chat.get("title"):
            # provisional title if empty for sidebar
            pass
        chat["model"] = body.get("model") or chat.get("model") or ""
        chat["effort"] = body.get("effort") or chat.get("effort") or ""
        assistant_id = "m_" + new_id()
        user_row_for_agent = dict(user)

    async def event_stream():
        queue: asyncio.Queue = asyncio.Queue()

        async def emit(ev: dict) -> None:
            await queue.put(ev)

        yield _sse({"type": "saved", "userMessage": user_msg, "assistantId": assistant_id})

        async def _runner():
            try:
                await agent.run_turn(
                    user_row=user_row_for_agent, chat=chat, user_message_row=user_msg,
                    assistant_id=assistant_id, model_row=model_row, provider_row=provider_row,
                    effort=effort, emit=emit, web_search=web_search,
                )
            except asyncio.CancelledError:
                raise
            except Exception as e:  # noqa: BLE001
                import traceback

                traceback.print_exc()
                await queue.put({"type": "error", "message": f"服务器内部错误：{type(e).__name__}: {e}"})
                await queue.put({"type": "done", "message": None})
            finally:
                await queue.put(None)

        task = asyncio.create_task(_runner())
        try:
            while True:
                ev = await queue.get()
                if ev is None:
                    break
                yield _sse(ev)
        finally:
            agent.CANCEL_FLAGS.add(assistant_id)
            if not task.done():
                task.cancel()
                try:
                    await asyncio.wait_for(task, timeout=3)
                except Exception:
                    pass
            else:
                try:
                    task.result()
                except Exception:
                    pass

    headers = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "keep-alive"}
    return StreamingResponse(event_stream(), media_type="text/event-stream; charset=utf-8", headers=headers)


# ---- groups ----

@router.post("/api/groups")
async def create_group(request: Request):
    user = get_current_user(request)
    body = await request.json()
    title = str(body.get("title") or "新分组")[:40]
    chat_ids = body.get("chatIds") or []
    gid = "g_" + new_id()
    with get_db() as conn:
        conn.execute("INSERT INTO groups(id, username, title, created_at) VALUES(?,?,?,?)", (gid, user["username"], title, now_ms()))
        for cid in chat_ids:
            conn.execute(
                "UPDATE chats SET group_id=? WHERE id=? AND username=?",
                (gid, str(cid), user["username"]),
            )
    return {"id": gid, "title": title, "collapsed": False, "isProject": False, "projectNotes": ""}


@router.patch("/api/groups/{group_id}")
async def patch_group(group_id: str, request: Request):
    user = get_current_user(request)
    body = await request.json()
    with get_db() as conn:
        row = conn.execute("SELECT * FROM groups WHERE id=? AND username=?", (group_id, user["username"])).fetchone()
        if not row:
            raise ApiError(404, "找不到分组")
        sets, vals = [], []
        if "title" in body:
            sets.append("title=?")
            vals.append(str(body.get("title") or "").strip()[:40] or row["title"])
        if "collapsed" in body:
            sets.append("collapsed=?")
            vals.append(1 if body.get("collapsed") else 0)
        if "projectNotes" in body:
            sets.append("project_notes=?")
            vals.append(str(body.get("projectNotes") or "")[:4000])
        if "isProject" in body:
            sets.append("is_project=?")
            vals.append(1 if body.get("isProject") else 0)
        if sets:
            vals.extend([group_id, user["username"]])
            conn.execute(f"UPDATE groups SET {', '.join(sets)} WHERE id=? AND username=?", vals)
        g = conn.execute("SELECT * FROM groups WHERE id=?", (group_id,)).fetchone()
        return {"id": g["id"], "title": g["title"], "collapsed": bool(g["collapsed"]), "isProject": bool(g["is_project"]), "projectNotes": g["project_notes"]}


@router.delete("/api/groups/{group_id}")
async def delete_group(group_id: str, request: Request):
    user = get_current_user(request)
    with get_db() as conn:
        conn.execute("UPDATE chats SET group_id=NULL WHERE group_id=? AND username=?", (group_id, user["username"]))
        conn.execute("DELETE FROM groups WHERE id=? AND username=?", (group_id, user["username"]))
    return {"ok": True}


@router.post("/api/groups/{group_id}/chats")
async def assign_chat(group_id: str, request: Request):
    user = get_current_user(request)
    body = await request.json()
    chat_id = str(body.get("chatId") or "")
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM groups WHERE id=? AND username=?", (group_id, user["username"])).fetchone():
            raise ApiError(404, "找不到分组")
        conn.execute("UPDATE chats SET group_id=? WHERE id=? AND username=?", (group_id, chat_id, user["username"]))
    return {"ok": True}
