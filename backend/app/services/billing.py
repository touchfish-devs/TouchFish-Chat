from decimal import Decimal, InvalidOperation
from typing import Any

from .. import config
from ..db import get_db, get_setting, now_ms, row_to_dict
from ..security import today_str


def to_decimal(v: Any) -> Decimal:
    try:
        return Decimal(str(v if v not in (None, "") else "0"))
    except (InvalidOperation, ValueError):
        return Decimal("0")


def get_markup(conn) -> Decimal:
    return to_decimal(get_setting(conn, "markup", "1") or "1")


def compute_cost_micro(model: dict, usage: dict, markup: Decimal) -> int:
    """Cost in micro-yuan. Prices are cost price in 元 / 百万 token."""
    inp_total = int(usage.get("input_tokens") or 0)
    out = int(usage.get("output_tokens") or 0)
    cache_read = int(usage.get("cache_read_tokens") or 0)
    cache_write = int(usage.get("cache_write_tokens") or 0)
    uncached = max(0, inp_total - cache_read - cache_write)
    cost = (
        Decimal(uncached) * to_decimal(model.get("price_input"))
        + Decimal(cache_read) * to_decimal(model.get("price_cache_read"))
        + Decimal(cache_write) * to_decimal(model.get("price_cache_write5m"))
        + Decimal(out) * to_decimal(model.get("price_output"))
    ) * markup
    return int(cost.to_integral_value())


def record_usage(
    username: str,
    chat_id: str | None,
    message_id: str | None,
    model: dict,
    kind: str,
    usage: dict,
    charged: bool,
) -> dict:
    """Persist a usage event and deduct balance for paid users. Returns event info."""
    with get_db() as conn:
        markup = get_markup(conn)
        # 接口单独配置的倍率与全局（总）售价倍率相乘；接口倍率留空按 1
        prov_markup = Decimal("1")
        prov_id = model.get("provider_id")
        if prov_id:
            prow = conn.execute("SELECT markup FROM providers WHERE id=?", (prov_id,)).fetchone()
            if prow is not None and (prow["markup"] or "").strip():
                prov_markup = to_decimal(prow["markup"])
        effective = markup * prov_markup
        cost = compute_cost_micro(model, usage, Decimal("1"))
        charged_amt = compute_cost_micro(model, usage, effective) if charged else 0
        cur = conn.execute(
            """INSERT INTO usage_events(username, chat_id, message_id, model_id, kind,
                input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
                cache_miss_tokens, cost_micro, charged, day, created_at)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                username,
                chat_id,
                message_id,
                model.get("id"),
                kind,
                int(usage.get("input_tokens") or 0),
                int(usage.get("output_tokens") or 0),
                int(usage.get("cache_read_tokens") or 0),
                int(usage.get("cache_write_tokens") or 0),
                int(usage.get("cache_miss_tokens") or 0),
                cost,
                charged_amt,
                today_str(),
                now_ms(),
            ),
        )
        if charged and charged_amt:
            conn.execute(
                "UPDATE users SET balance = balance - ? WHERE username = ?",
                (charged_amt, username),
            )
        bal = conn.execute("SELECT balance FROM users WHERE username=?", (username,)).fetchone()
        return {
            "id": cur.lastrowid,
            "cost_micro": cost,
            "charged_micro": charged_amt,
            "balance": bal["balance"] if bal else 0,
        }


def usage_totals_for_chat(chat_id: str) -> dict:
    with get_db() as conn:
        row = conn.execute(
            """SELECT COALESCE(SUM(input_tokens),0) AS input_tokens,
                      COALESCE(SUM(output_tokens),0) AS output_tokens,
                      COALESCE(SUM(cache_read_tokens),0) AS cache_read_tokens,
                      COALESCE(SUM(cache_write_tokens),0) AS cache_write_tokens,
                      COALESCE(SUM(cache_miss_tokens),0) AS cache_miss_tokens,
                      COALESCE(SUM(cost_micro),0) AS cost_micro,
                      COALESCE(SUM(charged),0) AS charged_micro,
                      COUNT(*) AS calls
               FROM usage_events WHERE chat_id=?""",
            (chat_id,),
        ).fetchone()
        return {k: row[k] for k in row.keys()}


def usage_for_message(message_id: str) -> dict:
    with get_db() as conn:
        row = conn.execute(
            """SELECT COALESCE(SUM(input_tokens),0) AS input_tokens,
                      COALESCE(SUM(output_tokens),0) AS output_tokens,
                      COALESCE(SUM(cache_read_tokens),0) AS cache_read_tokens,
                      COALESCE(SUM(cache_write_tokens),0) AS cache_write_tokens,
                      COALESCE(SUM(cache_miss_tokens),0) AS cache_miss_tokens,
                      COALESCE(SUM(cost_micro),0) AS cost_micro,
                      COALESCE(SUM(charged),0) AS charged_micro,
                      COUNT(*) AS calls
               FROM usage_events WHERE message_id=?""",
            (message_id,),
        ).fetchone()
        return {k: row[k] for k in row.keys()}
