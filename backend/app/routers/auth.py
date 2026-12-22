import json
import re
import time

from fastapi import APIRouter, Request, Response

from .. import config
from ..db import get_db, get_setting, json_loads, now_ms, row_to_dict, set_setting
from ..deps import ApiError, get_current_user, user_public
from ..security import hash_password, new_token, verify_password

router = APIRouter()

USERNAME_RE = re.compile(r"^[A-Za-z0-9_-]{2,32}$")


def _set_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        config.SESSION_COOKIE,
        token,
        max_age=config.SESSION_DAYS * 86400,
        httponly=True,
        samesite="lax",
        path="/",
    )


def _create_session(conn, username: str) -> str:
    token = new_token()
    now = now_ms()
    conn.execute(
        "INSERT INTO sessions(token, username, created_at, expires_at) VALUES(?,?,?,?)",
        (token, username, now, now + config.SESSION_DAYS * 86400 * 1000),
    )
    return token


@router.post("/auth/login")
async def login(request: Request, response: Response):
    body = await request.json()
    username = str(body.get("username") or "").strip()
    password = str(body.get("password") or "")
    with get_db() as conn:
        row = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        if not row or not verify_password(password, row["password_hash"]):
            raise ApiError(401, "用户名或密码不正确")
        if row["disabled"]:
            raise ApiError(403, "账号已停用：" + (row["disabled_reason"] or ""), disabled=True)
        token = _create_session(conn, username)
    _set_cookie(response, token)
    return user_public(row)


@router.post("/auth/register")
async def register(request: Request, response: Response):
    body = await request.json()
    username = str(body.get("username") or "").strip()
    display_name = str(body.get("displayName") or "").strip() or username
    password = str(body.get("password") or "")
    code = str(body.get("code") or "").strip().upper()

    if not USERNAME_RE.match(username):
        raise ApiError(400, "用户名为 2–32 位字母、数字、下划线或短横线")
    if len(password) < 8:
        raise ApiError(400, "密码至少 8 位")
    if len(display_name) > 32:
        raise ApiError(400, "显示名称最多 32 个字")

    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
            pass
        else:
            raise ApiError(409, "用户名已被注册")

        reg_open = get_setting(conn, "registration_open", "1") == "1"
        need_invite = get_setting(conn, "require_invite", "0") == "1"
        invite = None
        if code:
            invite = conn.execute("SELECT * FROM invites WHERE code=?", (code,)).fetchone()
            if not invite:
                raise ApiError(400, "邀请码不存在")
            if invite["revoked"]:
                raise ApiError(400, "邀请码已作废")
            if invite["expires_at"] and invite["expires_at"] < now_ms():
                raise ApiError(400, "邀请码已过期")
            if invite["uses"] >= invite["max_uses"]:
                raise ApiError(400, "邀请码已用完")
        elif need_invite:
            raise ApiError(400, "注册需要邀请码")
        elif not reg_open:
            raise ApiError(403, "当前暂未开放注册，请联系管理员")

        invite_gift = int(invite["gift"]) if invite else 0
        initial_balance = int(get_setting(conn, "register_gift", "0") or 0)
        balance = invite_gift if invite_gift else initial_balance
        now = now_ms()
        conn.execute(
            """INSERT INTO users(username, password_hash, display_name, role, balance, created_at)
               VALUES(?,?,?,?,?,?)""",
            (username, hash_password(password), display_name, "student", balance, now),
        )
        if balance:
            conn.execute(
                "INSERT INTO ledger(username, kind, amount, note, created_at) VALUES(?,?,?,?,?)",
                (username, "gift", balance, "注册赠送" if invite_gift else "初始余额", now),
            )
        if invite:
            used = json_loads(invite["used_by"], [])
            used.append(username)
            conn.execute(
                "UPDATE invites SET uses=uses+1, used_by=? WHERE code=?",
                (json.dumps(used, ensure_ascii=False), code),
            )
        token = _create_session(conn, username)
        row = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
    _set_cookie(response, token)
    return user_public(row)


@router.post("/auth/logout")
async def logout(request: Request, response: Response):
    token = request.cookies.get(config.SESSION_COOKIE)
    if token:
        with get_db() as conn:
            conn.execute("DELETE FROM sessions WHERE token=?", (token,))
    response.delete_cookie(config.SESSION_COOKIE, path="/")
    return {"ok": True}


@router.get("/auth/me")
async def me(request: Request):
    user = get_current_user(request)
    return user_public(user)


@router.get("/auth/options")
async def options():
    from .tf_auth import tf_auth_public_enabled

    with get_db() as conn:
        return {
            "sms": False,
            "open": get_setting(conn, "registration_open", "1") == "1",
            "needInvite": get_setting(conn, "require_invite", "0") == "1",
            "registerGift": int(get_setting(conn, "register_gift", "0") or 0),
            "touchfish": tf_auth_public_enabled(conn),
        }


@router.post("/auth/name")
async def change_name(request: Request):
    user = get_current_user(request)
    body = await request.json()
    name = str(body.get("displayName") or "").strip()
    if not name or len(name) > 32:
        raise ApiError(400, "显示名称需为 1–32 个字")
    with get_db() as conn:
        conn.execute("UPDATE users SET display_name=? WHERE username=?", (name, user["username"]))
        row = conn.execute("SELECT * FROM users WHERE username=?", (user["username"],)).fetchone()
    return {"displayName": row["display_name"]}


@router.post("/auth/password")
async def change_password(request: Request, response: Response):
    user = get_current_user(request)
    body = await request.json()
    old = str(body.get("oldPassword") or "")
    new = str(body.get("newPassword") or "")
    if not verify_password(old, user["password_hash"]):
        raise ApiError(400, "当前密码不正确")
    if len(new) < 8:
        raise ApiError(400, "新密码至少 8 位")
    with get_db() as conn:
        conn.execute("UPDATE users SET password_hash=? WHERE username=?", (hash_password(new), user["username"]))
        conn.execute("DELETE FROM sessions WHERE username=?", (user["username"],))
        token = _create_session(conn, user["username"])
    _set_cookie(response, token)
    return {"ok": True}


@router.post("/auth/guide-read")
async def guide_read(request: Request):
    user = get_current_user(request)
    with get_db() as conn:
        conn.execute("UPDATE users SET guide_read=1 WHERE username=?", (user["username"],))
    return {"ok": True}
