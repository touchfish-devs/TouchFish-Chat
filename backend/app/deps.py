from typing import Any

from fastapi import Request
from fastapi.responses import JSONResponse

from . import config
from .db import get_db, now_ms, row_to_dict
from .security import today_str


class ApiError(Exception):
    def __init__(self, status: int, message: str, **extra: Any):
        self.status = status
        self.body = {"error": message, **extra}
        super().__init__(message)


async def api_error_handler(request: Request, exc: ApiError):
    return JSONResponse(exc.body, status_code=exc.status)


def user_public(row) -> dict:
    keys = row.keys()
    email = row["email"] if "email" in keys else ""
    email_verified = row["email_verified"] if "email_verified" in keys else 0
    return {
        "username": row["username"],
        "displayName": row["display_name"],
        "role": row["role"],
        "balance": row["balance"],
        "phone": None,
        "email": email or "",
        "emailVerified": bool(email_verified),
        "createdAt": row["created_at"],
        "guideRead": row["guide_read"],
    }


def get_current_user(request: Request) -> dict:
    token = request.cookies.get(config.SESSION_COOKIE)
    if not token:
        raise ApiError(401, "登录已过期，请重新登录")
    with get_db() as conn:
        sess = conn.execute("SELECT * FROM sessions WHERE token=?", (token,)).fetchone()
        if not sess or sess["expires_at"] < now_ms():
            raise ApiError(401, "登录已过期，请重新登录")
        row = conn.execute("SELECT * FROM users WHERE username=?", (sess["username"],)).fetchone()
        if not row:
            raise ApiError(401, "登录已过期，请重新登录")
        if row["disabled"]:
            raise ApiError(403, "账号已停用", disabled=True, reason=row["disabled_reason"] or "")
        return row_to_dict(row)


def try_get_current_user(request: Request) -> dict | None:
    try:
        return get_current_user(request)
    except ApiError:
        return None


def require_admin(request: Request) -> dict:
    user = get_current_user(request)
    if user["role"] != "admin":
        raise ApiError(403, "没有权限执行此操作")
    return user


def get_user_models(conn, user: dict | None = None) -> list[dict]:
    rows = conn.execute("SELECT * FROM models WHERE enabled=1 ORDER BY sort, created_at").fetchall()
    out = []
    for r in rows:
        d = {
            "id": r["id"],
            "label": r["label"],
            "defaultEffort": r["default_effort"] or "",
            "lockedEffort": r["locked_effort"] or "",
            "supportsReasoning": bool(r["supports_reasoning"]),
        }
        out.append(d)
    return out


def get_modes(conn, models: list[dict] | None = None) -> dict:
    gm = conn.execute("SELECT value FROM settings WHERE key='general_default_model'").fetchone()
    ge = conn.execute("SELECT value FROM settings WHERE key='general_default_effort'").fetchone()
    ids = {m["id"] for m in (models or [])}
    general = {
        "defaultModel": gm["value"] if gm and gm["value"] in ids else (models[0]["id"] if models else ""),
        "defaultEffort": ge["value"] if ge and ge["value"] in config.EFFORTS else "high",
    }
    return {"general": general}


def resolve_chat_model(conn, chat: dict | None, requested_model: str | None, mode: str, fallback: str | None = None) -> dict:
    """Return model row dict for a chat turn."""
    models = [row_to_dict(r) for r in conn.execute("SELECT * FROM models WHERE enabled=1 ORDER BY sort, created_at").fetchall()]
    by_id = {m["id"]: m for m in models}
    if requested_model and requested_model in by_id:
        return by_id[requested_model]
    if chat and chat.get("model") and chat["model"] in by_id:
        return by_id[chat["model"]]
    if fallback and fallback in by_id:
        return by_id[fallback]
    row = conn.execute("SELECT value FROM settings WHERE key='general_default_model'").fetchone()
    if row and row["value"] in by_id:
        return by_id[row["value"]]
    if not models:
        raise ApiError(503, "还没有可用的模型，请联系管理员配置")
    return models[0]


def resolve_effort(conn, chat: dict | None, model: dict, requested: str | None, mode: str) -> str:
    locked = model.get("locked_effort") or ""
    if locked:
        return locked
    if requested and requested in config.EFFORTS:
        return requested
    if chat and chat.get("effort") and chat["effort"] in config.EFFORTS:
        return chat["effort"]
    row = conn.execute("SELECT value FROM settings WHERE key='general_default_effort'").fetchone()
    if row and row["value"] in config.EFFORTS:
        return row["value"]
    if model.get("default_effort") and model["default_effort"] in config.EFFORTS:
        return model["default_effort"]
    return "high"
