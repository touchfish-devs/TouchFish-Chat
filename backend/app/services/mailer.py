"""SMTP 邮件发送（支持调试发件箱，不发真实邮件）。"""
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr
from typing import Optional

from ..db import get_db, get_setting, now_ms


def email_config(conn) -> dict:
    return {
        "host": (get_setting(conn, "smtp_host", "") or "").strip(),
        "port": int(get_setting(conn, "smtp_port", "587") or 587),
        "username": (get_setting(conn, "smtp_username", "") or "").strip(),
        "password": get_setting(conn, "smtp_password", "") or "",
        "from": (get_setting(conn, "smtp_from", "") or "").strip(),
        "tls": (get_setting(conn, "smtp_tls", "starttls") or "starttls").strip().lower(),
        "dev_mode": get_setting(conn, "email_dev_mode", "0") == "1",
    }


def send_mail(to_addr: str, subject: str, body: str, code: str = "") -> tuple[bool, str]:
    """发送邮件；调试模式或未配置 SMTP 时写入 email_outbox。返回 (ok, error)。"""
    to_addr = (to_addr or "").strip()
    if not to_addr:
        return False, "收件人为空"
    with get_db() as conn:
        cfg = email_config(conn)
        if cfg["dev_mode"]:
            conn.execute(
                "INSERT INTO email_outbox(to_addr, subject, body, code, created_at) VALUES(?,?,?,?,?)",
                (to_addr, subject, body, code, now_ms()),
            )
            return True, ""
        if not cfg["host"]:
            return False, "管理员尚未配置 SMTP 邮件服务"
    try:
        msg = EmailMessage()
        msg["Subject"] = subject
        from_addr = cfg["from"] or cfg["username"]
        msg["From"] = formataddr((None, from_addr)) if from_addr else to_addr
        msg["To"] = to_addr
        msg.set_content(body)
        tls = cfg["tls"]
        if tls == "ssl":
            server: smtplib.SMTP = smtplib.SMTP_SSL(cfg["host"], cfg["port"], timeout=15, context=ssl.create_default_context())
        else:
            server = smtplib.SMTP(cfg["host"], cfg["port"], timeout=15)
        try:
            if tls == "starttls":
                server.starttls(context=ssl.create_default_context())
            if cfg["username"]:
                server.login(cfg["username"], cfg["password"])
            server.send_message(msg)
        finally:
            try:
                server.quit()
            except Exception:
                pass
        return True, ""
    except Exception as e:  # noqa: BLE001
        return False, f"邮件发送失败：{type(e).__name__}: {e}"


def get_outbox(limit: int = 20) -> list[dict]:
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM email_outbox ORDER BY id DESC LIMIT ?", (max(1, min(int(limit or 20), 100)),)
        ).fetchall()
    return [
        {"id": r["id"], "to": r["to_addr"], "subject": r["subject"], "body": r["body"], "code": r["code"], "createdAt": r["created_at"]}
        for r in rows
    ]
