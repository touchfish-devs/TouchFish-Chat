"""TouchFish Auth 接入：OIDC 授权码 + PKCE 登录（作为 OAuth Client）。"""
import base64
import hashlib
import re
import secrets
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Request
from fastapi.responses import RedirectResponse

from ..db import get_db, get_setting, now_ms
from ..deps import ApiError
from ..security import hash_password
from .auth import USERNAME_RE, _create_session, _set_cookie

router = APIRouter()

STATE_TTL_MS = 10 * 60 * 1000


def tf_auth_config(conn) -> dict:
    return {
        "enabled": get_setting(conn, "tf_auth_enabled", "0") == "1",
        "base": (get_setting(conn, "tf_auth_base_url", "") or "").strip().rstrip("/"),
        "client_id": (get_setting(conn, "tf_auth_client_id", "") or "").strip(),
        "client_secret": (get_setting(conn, "tf_auth_client_secret", "") or "").strip(),
        "scopes": (get_setting(conn, "tf_auth_scopes", "") or "openid profile email").strip(),
        "allow_register": get_setting(conn, "tf_auth_allow_register", "1") == "1",
        "redirect_uri": (get_setting(conn, "tf_auth_redirect_uri", "") or "").strip(),
    }


def tf_auth_public_enabled(conn) -> bool:
    cfg = tf_auth_config(conn)
    return bool(cfg["enabled"] and cfg["base"] and cfg["client_id"])


def _safe_next(raw: str) -> str:
    s = str(raw or "").strip()
    if s.startswith("/") and not s.startswith("//") and "\\" not in s:
        return s
    return "/"


def _err_redirect(code: str) -> RedirectResponse:
    return RedirectResponse(url=f"/?auth_error={code}", status_code=302)


@router.get("/auth/touchfish/start")
async def tf_auth_start(request: Request, next: str = "/"):
    with get_db() as conn:
        cfg = tf_auth_config(conn)
        if not tf_auth_public_enabled(conn):
            raise ApiError(400, "未启用 TouchFish Auth 登录")
        redirect_uri = cfg["redirect_uri"] or (str(request.base_url).rstrip("/") + "/auth/touchfish/callback")
        state = secrets.token_urlsafe(24)
        verifier = secrets.token_urlsafe(48)  # 64 ASCII chars (43–128 required by PKCE)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).rstrip(b"=").decode()
        now = now_ms()
        conn.execute("DELETE FROM tf_auth_states WHERE expires_at < ?", (now,))
        conn.execute(
            "INSERT INTO tf_auth_states(state, verifier, next_path, redirect_uri, created_at, expires_at) VALUES(?,?,?,?,?,?)",
            (state, verifier, _safe_next(next), redirect_uri, now, now + STATE_TTL_MS),
        )
    params = {
        "response_type": "code",
        "client_id": cfg["client_id"],
        "redirect_uri": redirect_uri,
        "scope": cfg["scopes"] or "openid profile email",
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    return RedirectResponse(url=cfg["base"] + "/authorize?" + urlencode(params), status_code=302)


@router.get("/auth/touchfish/callback")
async def tf_auth_callback(request: Request, code: str = "", state: str = "", error: str = ""):
    if error:
        return _err_redirect("denied" if error == "access_denied" else "provider_error")
    if not code or not state:
        return _err_redirect("invalid_request")
    now = now_ms()
    with get_db() as conn:
        row = conn.execute("SELECT * FROM tf_auth_states WHERE state=?", (state,)).fetchone()
        if row:
            conn.execute("DELETE FROM tf_auth_states WHERE state=?", (state,))
    if not row or row["expires_at"] < now:
        return _err_redirect("state_expired")
    with get_db() as conn:
        cfg = tf_auth_config(conn)
    if not (cfg["base"] and cfg["client_id"]):
        return _err_redirect("not_configured")
    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            form = {
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": row["redirect_uri"],
                "client_id": cfg["client_id"],
                "code_verifier": row["verifier"],
            }
            if cfg["client_secret"]:
                form["client_secret"] = cfg["client_secret"]
            tr = await client.post(cfg["base"] + "/token", data=form, headers={"Accept": "application/json"})
            if tr.status_code >= 400:
                return _err_redirect("token_failed")
            tok = tr.json()
            access = str(tok.get("access_token") or "")
            if not access:
                return _err_redirect("token_failed")
            ur = await client.get(
                cfg["base"] + "/api/userinfo",
                headers={"Authorization": f"Bearer {access}", "Accept": "application/json"},
            )
            if ur.status_code >= 400:
                return _err_redirect("userinfo_failed")
            info = ur.json()
    except Exception:  # noqa: BLE001
        return _err_redirect("network_error")

    sub = str(info.get("sub") or "").strip()[:128]
    if not sub:
        return _err_redirect("userinfo_failed")
    username_claim = str(info.get("preferred_username") or "").strip()
    name_claim = str(info.get("name") or "").strip()
    email = str(info.get("email") or "").strip().lower()
    email_verified = bool(info.get("email_verified")) and bool(email)

    with get_db() as conn:
        link = conn.execute("SELECT * FROM tf_auth_links WHERE sub=?", (sub,)).fetchone()
        target = None
        if link:
            target = conn.execute("SELECT * FROM users WHERE username=?", (link["username"],)).fetchone()
            if not target:
                conn.execute("DELETE FROM tf_auth_links WHERE sub=?", (sub,))
                link = None
        if target is None and email_verified:
            # 按 TouchFish 已验证的邮箱匹配本站已有账号（同时绑定 sub）
            matched = conn.execute("SELECT * FROM users WHERE LOWER(email)=? AND email<>''", (email,)).fetchone()
            if matched is not None:
                target = matched
                conn.execute("DELETE FROM tf_auth_links WHERE sub=?", (sub,))
                conn.execute("INSERT INTO tf_auth_links(sub, username, created_at) VALUES(?,?,?)", (sub, target["username"], now_ms()))
        if target is None:
            if link is None:
                if not cfg["allow_register"]:
                    return _err_redirect("not_registered")
                if USERNAME_RE.match(username_claim or ""):
                    base_name = username_claim
                else:
                    cleaned = re.sub(r"[^A-Za-z0-9_-]", "", sub)[:20]
                    base_name = "tf_" + (cleaned or secrets.token_hex(4))
                username = base_name
                n = 1
                while conn.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
                    suffix = "_" + str(n)
                    username = base_name[: 32 - len(suffix)] + suffix
                    n += 1
                display = (name_claim or username_claim or username).strip()[:32] or username
                balance = int(get_setting(conn, "register_gift", "0") or 0)
                ts = now_ms()
                email_to_store = email if email_verified else ""
                conn.execute(
                    "INSERT INTO users(username, password_hash, display_name, role, balance, email, email_verified, created_at) VALUES(?,?,?,?,?,?,?,?)",
                    (
                        username, hash_password(secrets.token_urlsafe(24)), display, "student", balance,
                        email_to_store, 1 if email_to_store else 0, ts,
                    ),
                )
                if balance:
                    conn.execute(
                        "INSERT INTO ledger(username, kind, amount, note, created_at) VALUES(?,?,?,?,?)",
                        (username, "gift", balance, "TouchFish 登录创建", ts),
                    )
                conn.execute("INSERT INTO tf_auth_links(sub, username, created_at) VALUES(?,?,?)", (sub, username, ts))
                target = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        elif email_verified and target is not None:
            # 已有账号：用 TouchFish 已验证邮箱补全 / 标记邮箱（不覆盖其他账号已占用的邮箱）
            cur_email = (target["email"] or "").strip().lower()
            if cur_email == email and not target["email_verified"]:
                conn.execute("UPDATE users SET email_verified=1 WHERE username=?", (target["username"],))
                target = conn.execute("SELECT * FROM users WHERE username=?", (target["username"],)).fetchone()
            elif not cur_email:
                taken = conn.execute(
                    "SELECT 1 FROM users WHERE LOWER(email)=? AND email<>'' AND username<>?", (email, target["username"])
                ).fetchone()
                if not taken:
                    conn.execute("UPDATE users SET email=?, email_verified=1 WHERE username=?", (email, target["username"]))
                    target = conn.execute("SELECT * FROM users WHERE username=?", (target["username"],)).fetchone()
        if target is None:
            return _err_redirect("token_failed")
        if target["disabled"]:
            return _err_redirect("disabled")
        token = _create_session(conn, target["username"])
    resp = RedirectResponse(url=_safe_next(row["next_path"]), status_code=302)
    _set_cookie(resp, token)
    return resp
