import json

from fastapi import APIRouter, Request

from ..db import get_db, get_setting, json_loads, now_ms, row_to_dict
from ..deps import ApiError, get_current_user
from ..security import today_str
from ..services import memory_service as ms

router = APIRouter()


@router.get("/api/billing")
async def billing(request: Request):
    user = get_current_user(request)
    username = user["username"]
    with get_db() as conn:
        rows = conn.execute(
            "SELECT day, chat_id, SUM(charged) AS charged, SUM(cost_micro) AS cost, SUM(input_tokens) AS inp, SUM(output_tokens) AS outp, SUM(cache_read_tokens) AS cr FROM usage_events WHERE username=? GROUP BY day, chat_id ORDER BY day DESC, cost DESC",
            (username,),
        ).fetchall()
        chats = {r["id"]: {"id": r["id"], "title": r["title"]} for r in conn.execute("SELECT id, title FROM chats WHERE username=?", (username,)).fetchall()}
        days_map: dict[str, dict] = {}
        for r in rows:
            day = r["day"]
            slot = days_map.setdefault(day, {"day": day, "amount": 0, "cost": 0, "chats": []})
            title = chats.get(r["chat_id"], {}).get("title") if r["chat_id"] in chats else ""
            slot["amount"] += r["charged"] or 0
            slot["cost"] += r["cost"] or 0
            slot["chats"].append({"chatId": r["chat_id"], "title": title or "已删除的对话", "amount": r["charged"] or 0, "cost": r["cost"] or 0})
        days = sorted(days_map.values(), key=lambda x: x["day"], reverse=True)[:90]
        ledger_rows = conn.execute("SELECT * FROM ledger WHERE username=? ORDER BY created_at DESC LIMIT 200", (username,)).fetchall()
        credits = [{"at": l["created_at"], "kind": l["kind"], "amount": l["amount"], "note": l["note"]} for l in ledger_rows]
        today = today_str()
        trow = conn.execute(
            "SELECT COALESCE(SUM(input_tokens),0) inp, COALESCE(SUM(output_tokens),0) outp, COALESCE(SUM(cache_read_tokens),0) cr, COALESCE(SUM(cost_micro),0) cost, COALESCE(SUM(charged),0) charged FROM usage_events WHERE username=? AND day=?",
            (username, today),
        ).fetchone()
        bal = conn.execute("SELECT balance FROM users WHERE username=?", (username,)).fetchone()
        return {
            "balance": bal["balance"],
            "days": days,
            "credits": credits,
            "today": {"inputTokens": trow["inp"], "outputTokens": trow["outp"], "cacheReadTokens": trow["cr"], "costMicro": trow["cost"], "chargedMicro": trow["charged"]},
        }


@router.post("/api/redeem")
async def redeem_code(request: Request):
    user = get_current_user(request)
    body = await request.json()
    code = str(body.get("code") or "").strip().upper()
    if not code:
        raise ApiError(400, "请输入兑换码")
    username = user["username"]
    now = now_ms()
    with get_db() as conn:
        if get_setting(conn, "recharge_enabled", "0") != "1":
            raise ApiError(403, "充值功能未开放，请联系管理员", code="recharge_disabled")
        row = conn.execute("SELECT * FROM redeem_codes WHERE code=?", (code,)).fetchone()
        if not row:
            raise ApiError(404, "兑换码不存在")
        if row["revoked"]:
            raise ApiError(400, "兑换码已作废")
        if row["expires_at"] and row["expires_at"] < now:
            raise ApiError(400, "兑换码已过期")
        used_by = json_loads(row["used_by"], [])
        if username in used_by:
            raise ApiError(400, "你已经兑换过这个兑换码")
        if row["uses"] >= row["max_uses"]:
            raise ApiError(400, "兑换码已被用完")
        amount = int(row["amount"] or 0)
        used_by.append(username)
        conn.execute(
            "UPDATE redeem_codes SET uses=uses+1, used_by=? WHERE code=?",
            (json.dumps(used_by, ensure_ascii=False), code),
        )
        conn.execute("UPDATE users SET balance = balance + ? WHERE username=?", (amount, username))
        conn.execute(
            "INSERT INTO ledger(username, kind, amount, note, created_at) VALUES(?,?,?,?,?)",
            (username, "redeem", amount, f"兑换码 {code}", now),
        )
        bal = conn.execute("SELECT balance FROM users WHERE username=?", (username,)).fetchone()
    return {"ok": True, "amount": amount, "balance": bal["balance"] if bal else 0}


@router.get("/api/memory/summary")
async def memory_summary(request: Request):
    user = get_current_user(request)
    summary = ms.memory_summary(user["username"])
    summary["tags"] = ms.list_tags(user["username"])
    return summary
