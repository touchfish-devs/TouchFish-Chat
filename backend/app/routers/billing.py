from fastapi import APIRouter, Request

from ..db import get_db, now_ms, row_to_dict
from ..deps import get_current_user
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


@router.get("/api/memory/summary")
async def memory_summary(request: Request):
    user = get_current_user(request)
    summary = ms.memory_summary(user["username"])
    summary["tags"] = ms.list_tags(user["username"])
    return summary
