"""验证码：图形验证码 + Turnstile / hCaptcha 校验。"""
import base64
import io
import random
import secrets

import httpx
from fastapi import APIRouter

from ..db import get_db, get_setting, now_ms
from ..deps import ApiError

router = APIRouter()

CAPTCHA_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
CAPTCHA_TTL_MS = 5 * 60 * 1000


def captcha_config(conn) -> dict:
    return {
        "provider": (get_setting(conn, "captcha_provider", "off") or "off").strip().lower(),
        "site_key": (get_setting(conn, "captcha_site_key", "") or "").strip(),
        "secret_key": (get_setting(conn, "captcha_secret_key", "") or "").strip(),
        "on_login": get_setting(conn, "captcha_on_login", "0") == "1",
        "on_register": get_setting(conn, "captcha_on_register", "0") == "1",
    }


def _render_captcha_png(code: str) -> bytes:
    from PIL import Image, ImageDraw, ImageFont

    w, h = 132, 44
    img = Image.new("RGB", (w, h), (246, 247, 249))
    draw = ImageDraw.Draw(img)
    rnd = random.Random(secrets.randbelow(1 << 30))
    for _ in range(5):
        draw.line(
            [(rnd.randint(0, w), rnd.randint(0, h)), (rnd.randint(0, w), rnd.randint(0, h))],
            fill=(184, 190, 199),
            width=1,
        )
    for _ in range(60):
        draw.point((rnd.randint(0, w - 1), rnd.randint(0, h - 1)), fill=(150, 156, 168))
    try:
        font = ImageFont.load_default(size=28)
    except Exception:
        font = ImageFont.load_default()
    for i, ch in enumerate(code):
        color = (rnd.randint(20, 70), rnd.randint(40, 100), rnd.randint(90, 150))
        x = 12 + i * 28 + rnd.randint(-2, 2)
        y = rnd.randint(2, 9)
        draw.text((x, y), ch, font=font, fill=color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


@router.get("/auth/captcha")
async def get_image_captcha():
    with get_db() as conn:
        cfg = captcha_config(conn)
        if cfg["provider"] != "image":
            raise ApiError(400, "当前未启用图形验证码")
        code = "".join(secrets.choice(CAPTCHA_ALPHABET) for _ in range(4))
        cid = "cap_" + secrets.token_urlsafe(12)
        now = now_ms()
        conn.execute("DELETE FROM captchas WHERE expires_at < ?", (now,))
        conn.execute(
            "INSERT INTO captchas(id, code, expires_at, created_at) VALUES(?,?,?,?)",
            (cid, code, now + CAPTCHA_TTL_MS, now),
        )
    png = _render_captcha_png(code)
    return {"id": cid, "image": "data:image/png;base64," + base64.b64encode(png).decode()}


async def verify_captcha(body: dict, purpose: str) -> None:
    """按用途（login / register）校验验证码；未启用或该用途未开启时直接通过。"""
    provider = "off"
    cid = ""
    code = ""
    token = ""
    secret = ""
    captured = None
    with get_db() as conn:
        cfg = captcha_config(conn)
        provider = cfg["provider"]
        if provider not in ("turnstile", "hcaptcha", "image"):
            return
        needed = cfg["on_login"] if purpose == "login" else cfg["on_register"]
        if not needed:
            return
        if provider == "image":
            cid = str(body.get("captchaId") or "").strip()
            code = str(body.get("captchaCode") or "").strip().upper()
            if cid:
                row = conn.execute("SELECT * FROM captchas WHERE id=?", (cid,)).fetchone()
                if row:
                    # 一次性使用：校验前就消费掉，失败也不回滚
                    conn.execute("DELETE FROM captchas WHERE id=?", (cid,))
                    captured = dict(row)
        else:
            token = str(body.get("captchaToken") or "").strip()
            secret = cfg["secret_key"]
    if provider == "image":
        if not cid or not code:
            raise ApiError(400, "请填写图形验证码", code="captcha_required")
        if not captured or captured["expires_at"] < now_ms():
            raise ApiError(400, "图形验证码已过期，请刷新后重试", code="captcha_expired")
        if str(captured["code"]).upper() != code:
            raise ApiError(400, "图形验证码不正确", code="captcha_wrong")
        return
    if not token:
        raise ApiError(400, "请先完成人机验证", code="captcha_required")
    if not secret:
        raise ApiError(503, "验证码服务未配置，请联系管理员", code="captcha_misconfigured")
    url = (
        "https://challenges.cloudflare.com/turnstile/v0/siteverify"
        if provider == "turnstile"
        else "https://api.hcaptcha.com/siteverify"
    )
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            r = await client.post(url, data={"secret": secret, "response": token})
            data = r.json()
        if not data.get("success"):
            raise ApiError(400, "人机验证失败，请重试", code="captcha_failed")
    except ApiError:
        raise
    except Exception:  # noqa: BLE001
        raise ApiError(503, "验证服务暂不可用，请稍后重试", code="captcha_unavailable")
