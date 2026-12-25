"""Chat sharing: snapshot share links, public read-only view, fork for logged-in users."""
import json
import re
import shutil
from urllib.parse import unquote

from fastapi import APIRouter, Request

from .. import workspace as ws
from ..db import get_db, json_loads, now_ms
from ..deps import ApiError, get_current_user
from ..security import new_id
from ..services import chats_service as cs

router = APIRouter()

SHARE_EXPIRY_DAYS = (1, 7, 30)
DAY_MS = 24 * 3600 * 1000


def _parse_days(value) -> int | None:
    """None/0/空字符串表示永久；否则只接受 1、7、30 天。"""
    if value is None or value == "" or value == 0:
        return None
    try:
        n = int(value)
    except Exception:
        raise ApiError(400, "有效期只能选 1、7、30 天或永久")
    if n == 0:
        return None
    if n not in SHARE_EXPIRY_DAYS:
        raise ApiError(400, "有效期只能选 1、7、30 天或永久")
    return n


def _expires_at_of(row) -> int | None:
    return row["expires_at"] if "expires_at" in row.keys() else None


def _is_expired(row, now: int | None = None) -> bool:
    exp = _expires_at_of(row)
    return exp is not None and exp <= (now if now is not None else now_ms())


def _valid_share(conn, share_id: str):
    row = conn.execute("SELECT * FROM chat_shares WHERE id=?", (share_id,)).fetchone()
    if not row or row["revoked"]:
        raise ApiError(404, "分享链接不存在或已撤销")
    if _is_expired(row):
        raise ApiError(404, "分享链接已过期")
    return row


# 工作区文件路径（output/…、docs/…、uploads/…），可带前导 /，前面不能是单词/点/横线
_PATH_RE = re.compile(r"(?<![\w.-])(/?(?:output|docs|uploads)/[^\s\"'`<>()\[\]{}，。；）]+)")
_MD_LINK_RE = re.compile(r"!?\[[^\]]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")


def _collect_share_files(username: str, messages: list[dict]) -> list[str]:
    """References to owner workspace files mentioned in the shared messages (for viewer access & fork copy)."""
    found: list[str] = []
    seen: set[str] = set()

    def add(raw: str) -> None:
        s = str(raw or "").strip()
        if not s:
            return
        if s.startswith("workspace:/"):
            s = s[len("workspace:/"):]
        for sep in ("#", "?"):
            if sep in s:
                s = s.split(sep, 1)[0]
        s = unquote(s)
        s = s.rstrip(".,;:!?，。；：！？）)】」』\"'`")
        try:
            rel = ws.normalize_rel(s)
        except ValueError:
            return
        if not rel or ".." in rel.split("/"):
            return
        if rel.split("/", 1)[0] not in ("output", "docs", "uploads"):
            return
        if rel in seen:
            return
        try:
            if not ws.file_exists(username, rel):
                return
        except Exception:
            return
        seen.add(rel)
        found.append(rel)

    def scan_text(text: str) -> None:
        if not text:
            return
        for m in _MD_LINK_RE.finditer(text):
            add(m.group(1))
        for m in _PATH_RE.finditer(text):
            add(m.group(1))

    for m in messages:
        for p in m.get("parts") or []:
            if not isinstance(p, dict):
                continue
            t = p.get("type")
            if t == "file":
                add(p.get("path") or "")
            elif t == "text":
                scan_text(str(p.get("text") or ""))
            elif t == "tool":
                out = p.get("output")
                if isinstance(out, str):
                    scan_text(out)
                else:
                    try:
                        scan_text(json.dumps(out, ensure_ascii=False))
                    except Exception:
                        pass
    return found


def _share_out(r) -> dict:
    return {
        "id": r["id"],
        "chatId": r["chat_id"],
        "title": r["title"] or "新对话",
        "allowFork": bool(r["allow_fork"]),
        "createdAt": r["created_at"],
        "expiresAt": _expires_at_of(r),
        "revoked": bool(r["revoked"]),
    }


@router.get("/api/chats/{chat_id}/share")
async def get_chat_share(chat_id: str, request: Request):
    user = get_current_user(request)
    with get_db() as conn:
        chat = conn.execute("SELECT 1 FROM chats WHERE id=? AND username=?", (chat_id, user["username"])).fetchone()
        if not chat:
            raise ApiError(404, "找不到该对话")
        row = conn.execute(
            "SELECT * FROM chat_shares WHERE chat_id=? AND username=? AND revoked=0 AND (expires_at IS NULL OR expires_at>?) ORDER BY created_at DESC LIMIT 1",
            (chat_id, user["username"], now_ms()),
        ).fetchone()
    return {"share": _share_out(row) if row else None}


@router.post("/api/chats/{chat_id}/share")
async def create_chat_share(chat_id: str, request: Request):
    user = get_current_user(request)
    try:
        body = await request.json()
    except Exception:
        body = {}
    allow_fork = body.get("allowFork", True) is not False
    days = _parse_days(body.get("days"))
    with get_db() as conn:
        chat = conn.execute("SELECT * FROM chats WHERE id=? AND username=?", (chat_id, user["username"])).fetchone()
        if not chat:
            raise ApiError(404, "找不到该对话")
        path = cs.load_path(conn, chat_id)
        if not path:
            raise ApiError(400, "这个对话还没有内容，不能分享")
        praised = {r["message_id"] for r in conn.execute("SELECT message_id FROM praises WHERE chat_id=?", (chat_id,)).fetchall()}
        messages = [cs.msg_dict(m, praised=(m["id"] in praised)) for m in path]
        title = (chat["title"] or "新对话")[:80]
    files = _collect_share_files(user["username"], messages)
    sid = "s_" + new_id()
    now = now_ms()
    expires_at = now + days * DAY_MS if days else None
    with get_db() as conn:
        # one active share link per chat: creating a new snapshot revokes the old link
        conn.execute("UPDATE chat_shares SET revoked=1 WHERE chat_id=? AND revoked=0", (chat_id,))
        conn.execute(
            "INSERT INTO chat_shares(id, chat_id, username, title, messages, files, allow_fork, revoked, expires_at, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (
                sid, chat_id, user["username"], title,
                json.dumps(messages, ensure_ascii=False), json.dumps(files, ensure_ascii=False),
                1 if allow_fork else 0, 0, expires_at, now,
            ),
        )
        row = conn.execute("SELECT * FROM chat_shares WHERE id=?", (sid,)).fetchone()
    return _share_out(row)


@router.patch("/api/shares/{share_id}")
async def patch_share(share_id: str, request: Request):
    user = get_current_user(request)
    body = await request.json()
    with get_db() as conn:
        row = conn.execute("SELECT * FROM chat_shares WHERE id=?", (share_id,)).fetchone()
        if not row:
            raise ApiError(404, "分享不存在")
        if row["username"] != user["username"]:
            raise ApiError(403, "没有权限修改这个分享")
        if "allowFork" in body:
            conn.execute("UPDATE chat_shares SET allow_fork=? WHERE id=?", (1 if body["allowFork"] else 0, share_id))
        if "days" in body:
            days = _parse_days(body.get("days"))
            expires_at = now_ms() + days * DAY_MS if days else None
            conn.execute("UPDATE chat_shares SET expires_at=? WHERE id=?", (expires_at, share_id))
        row = conn.execute("SELECT * FROM chat_shares WHERE id=?", (share_id,)).fetchone()
    return _share_out(row)


@router.delete("/api/shares/{share_id}")
async def revoke_share(share_id: str, request: Request):
    user = get_current_user(request)
    with get_db() as conn:
        row = conn.execute("SELECT * FROM chat_shares WHERE id=?", (share_id,)).fetchone()
        if not row:
            raise ApiError(404, "分享不存在")
        if row["username"] != user["username"] and user["role"] != "admin":
            raise ApiError(403, "没有权限撤销这个分享")
        conn.execute("UPDATE chat_shares SET revoked=1 WHERE id=?", (share_id,))
    return {"ok": True}


@router.get("/api/shares/{share_id}")
async def public_share(share_id: str):
    with get_db() as conn:
        row = _valid_share(conn, share_id)
    return {
        "id": row["id"],
        "title": row["title"] or "新对话",
        "allowFork": bool(row["allow_fork"]),
        "createdAt": row["created_at"],
        "expiresAt": _expires_at_of(row),
        "messages": json_loads(row["messages"], []),
    }


@router.post("/api/shares/{share_id}/fork")
async def fork_share(share_id: str, request: Request):
    user = get_current_user(request)
    with get_db() as conn:
        row = _valid_share(conn, share_id)
        if not row["allow_fork"]:
            raise ApiError(400, "这个分享未开启「继续对话」")
        messages = json_loads(row["messages"], [])
        if not messages:
            raise ApiError(400, "分享内容为空")
        cid = "c_" + new_id()
        now = now_ms()
        title = (row["title"] or "新对话").strip()[:40] or "新对话"
        conn.execute(
            "INSERT INTO chats(id, username, title, mode, group_id, model, effort, leaf_id, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (cid, user["username"], title, "general", None, "", "", None, now, now),
        )
        parent = None
        last_id = None
        seq = 0
        for m in messages:
            if not isinstance(m, dict):
                continue
            role = "assistant" if m.get("role") == "assistant" else "user"
            mid = "m_" + new_id()
            parts = m.get("parts") if isinstance(m.get("parts"), list) else []
            md = m.get("metadata") if isinstance(m.get("metadata"), dict) else {}
            seq += 1
            conn.execute(
                "INSERT INTO messages(id, chat_id, username, role, parts, metadata, parent_id, created_at, seq) VALUES(?,?,?,?,?,?,?,?,?)",
                (mid, cid, user["username"], role, json.dumps(parts, ensure_ascii=False), json.dumps(md, ensure_ascii=False), parent, now, seq),
            )
            parent = mid
            last_id = mid
        if last_id:
            conn.execute("UPDATE chats SET leaf_id=? WHERE id=?", (last_id, cid))
        src_user = row["username"]
        files = json_loads(row["files"], [])
    # copy files referenced by the shared messages into the forking user's workspace
    for rel in files:
        try:
            src = ws.abs_path(src_user, rel)
            dst = ws.abs_path(user["username"], rel)
            if src.is_file() and not dst.exists():
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(src, dst)
        except Exception:
            pass
    return {"chatId": cid}
