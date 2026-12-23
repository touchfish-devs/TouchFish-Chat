import asyncio
import json
import re
import secrets

from fastapi import APIRouter, Request, Response

from .. import config
from ..db import get_db, get_setting, json_loads, now_ms, set_setting
from ..deps import ApiError, get_current_user, user_public
from ..security import hash_password, new_token, verify_password
from ..services import mailer

router = APIRouter()

USERNAME_RE = re.compile(r"^[A-Za-z0-9_-]{2,32}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _mask_email(email: str) -> str:
    e = str(email or "").strip()
    if "@" not in e:
        return e
    local, domain = e.split("@", 1)
    head = local[:1] if local else ""
    return f"{head}***@{domain}"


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


def _upsert_email_code(conn, username: str, email: str, code: str, now: int) -> None:
    conn.execute(
        "INSERT INTO email_codes(username, email, code, expires_at, created_at, attempts) VALUES(?,?,?,?,?,0) "
        "ON CONFLICT(username) DO UPDATE SET email=excluded.email, code=excluded.code, expires_at=excluded.expires_at, created_at=excluded.created_at, attempts=0",
        (username, email, code, now + 15 * 60 * 1000, now),
    )


async def _send_code_mail(brand: str, email: str, code: str) -> tuple[bool, str]:
    subject = f"{brand} 邮箱验证码"
    body = f"【{brand}】你的邮箱验证码是 {code}，15 分钟内有效。\n如果不是你本人操作，请忽略这封邮件。"
    return await asyncio.to_thread(mailer.send_mail, email, subject, body, code)


@router.post("/auth/login")
async def login(request: Request, response: Response):
    from .captcha import verify_captcha

    body = await request.json()
    username = str(body.get("username") or "").strip()
    password = str(body.get("password") or "")
    await verify_captcha(body, "login")
    with get_db() as conn:
        row = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        if not row or not verify_password(password, row["password_hash"]):
            raise ApiError(401, "用户名或密码不正确")
        if row["disabled"]:
            raise ApiError(403, "账号已停用：" + (row["disabled_reason"] or ""), disabled=True)
        email = row["email"] or ""
        if email and not row["email_verified"] and get_setting(conn, "email_verify_required", "0") == "1":
            raise ApiError(
                403, "邮箱尚未验证，请先完成邮箱验证",
                code="email_unverified", username=username, email=_mask_email(email),
            )
        token = _create_session(conn, username)
    _set_cookie(response, token)
    return user_public(row)


@router.post("/auth/register")
async def register(request: Request, response: Response):
    from .captcha import verify_captcha

    body = await request.json()
    username = str(body.get("username") or "").strip()
    display_name = str(body.get("displayName") or "").strip() or username
    password = str(body.get("password") or "")
    code = str(body.get("code") or "").strip().upper()
    email = str(body.get("email") or "").strip().lower()

    if not USERNAME_RE.match(username):
        raise ApiError(400, "用户名为 2–32 位字母、数字、下划线或短横线")
    if len(password) < 8:
        raise ApiError(400, "密码至少 8 位")
    if len(display_name) > 32:
        raise ApiError(400, "显示名称最多 32 个字")
    if email and (len(email) > 120 or not EMAIL_RE.match(email)):
        raise ApiError(400, "邮箱格式不正确")

    await verify_captcha(body, "register")

    with get_db() as conn:
        if conn.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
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

        email_required = get_setting(conn, "email_required", "0") == "1"
        verify_required = get_setting(conn, "email_verify_required", "0") == "1"
        if (email_required or verify_required) and not email:
            raise ApiError(400, "请填写邮箱")
        if email and conn.execute("SELECT 1 FROM users WHERE LOWER(email)=? AND email<>''", (email,)).fetchone():
            raise ApiError(409, "该邮箱已被其他账号使用")
        brand = get_setting(conn, "site_name", "TF AI") or "TF AI"
        invite_gift = int(invite["gift"]) if invite else 0
        initial_balance = int(get_setting(conn, "register_gift", "0") or 0)
        balance = invite_gift if invite_gift else initial_balance

    verify_code = None
    if verify_required:
        verify_code = f"{secrets.randbelow(1_000_000):06d}"
        ok, err = await _send_code_mail(brand, email, verify_code)
        if not ok:
            raise ApiError(503, err or "邮件发送失败，请联系管理员")

    now = now_ms()
    token = None
    with get_db() as conn:
        conn.execute(
            """INSERT INTO users(username, password_hash, display_name, role, balance, email, email_verified, created_at)
               VALUES(?,?,?,?,?,?,?,?)""",
            (username, hash_password(password), display_name, "student", balance, email, 0, now),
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
        if verify_required and verify_code:
            _upsert_email_code(conn, username, email, verify_code, now)
        else:
            token = _create_session(conn, username)
        row = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
    if verify_required:
        return {"needsVerification": True, "username": username, "email": _mask_email(email)}
    _set_cookie(response, token or "")
    return user_public(row)


@router.post("/auth/verify-email")
async def verify_email(request: Request, response: Response):
    body = await request.json()
    username = str(body.get("username") or "").strip()
    code = str(body.get("code") or "").strip()
    if not username:
        raise ApiError(400, "缺少用户名")
    if not re.match(r"^\d{6}$", code):
        raise ApiError(400, "请输入 6 位邮箱验证码")
    wrong = None
    with get_db() as conn:
        row = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        if not row:
            raise ApiError(404, "账号不存在")
        ec = conn.execute("SELECT * FROM email_codes WHERE username=?", (username,)).fetchone()
        if not ec:
            raise ApiError(400, "验证码不存在或已失效，请重新发送验证码")
        if ec["expires_at"] < now_ms():
            raise ApiError(400, "验证码已过期，请重新发送")
        if ec["attempts"] >= 5:
            raise ApiError(400, "尝试次数过多，请重新发送验证码")
        if ec["code"] != code:
            conn.execute("UPDATE email_codes SET attempts=attempts+1 WHERE username=?", (username,))
            wrong = True
        else:
            conn.execute("UPDATE users SET email=?, email_verified=1 WHERE username=?", (ec["email"], username))
            conn.execute("DELETE FROM email_codes WHERE username=?", (username,))
            token = _create_session(conn, username)
            row = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
    if wrong:
        raise ApiError(400, "验证码不正确")
    _set_cookie(response, token)
    return user_public(row)


@router.post("/auth/resend-verification")
async def resend_verification(request: Request):
    body = await request.json()
    username = str(body.get("username") or "").strip()
    with get_db() as conn:
        row = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        if not row:
            raise ApiError(404, "账号不存在")
        if not row["email"]:
            raise ApiError(400, "该账号没有绑定邮箱")
        if row["email_verified"]:
            return {"ok": True, "emailVerified": True}
        ec = conn.execute("SELECT * FROM email_codes WHERE username=?", (username,)).fetchone()
        if ec and now_ms() - ec["created_at"] < 60_000:
            raise ApiError(429, "发送过于频繁，请 60 秒后再试")
        email = row["email"]
        brand = get_setting(conn, "site_name", "TF AI") or "TF AI"
    code_val = f"{secrets.randbelow(1_000_000):06d}"
    ok, err = await _send_code_mail(brand, email, code_val)
    if not ok:
        raise ApiError(503, err or "邮件发送失败，请联系管理员")
    with get_db() as conn:
        _upsert_email_code(conn, username, email, code_val, now_ms())
    return {"ok": True, "email": _mask_email(email)}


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
    from .captcha import captcha_config
    from .tf_auth import tf_auth_public_enabled

    with get_db() as conn:
        cp = captcha_config(conn)
        provider = cp["provider"] if cp["provider"] in ("turnstile", "hcaptcha", "image") else "off"
        return {
            "sms": False,
            "open": get_setting(conn, "registration_open", "1") == "1",
            "needInvite": get_setting(conn, "require_invite", "0") == "1",
            "registerGift": int(get_setting(conn, "register_gift", "0") or 0),
            "touchfish": tf_auth_public_enabled(conn),
            "captcha": {
                "provider": provider,
                "siteKey": cp["site_key"] if provider in ("turnstile", "hcaptcha") else "",
                "login": provider != "off" and cp["on_login"],
                "register": provider != "off" and cp["on_register"],
            },
            "email": {
                "required": get_setting(conn, "email_required", "0") == "1",
                "verifyRequired": get_setting(conn, "email_verify_required", "0") == "1",
            },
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
