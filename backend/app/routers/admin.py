import asyncio
import json
import re
import secrets

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse

from .. import config
from ..db import get_db, get_setting, json_loads, now_ms, set_setting
from ..default_manual import DEFAULT_MANUAL
from ..deps import ApiError, get_current_user, require_admin
from ..security import hash_password, new_id, today_str
from ..services import chats_service as cs
from ..services.billing import to_decimal

router = APIRouter()

USERNAME_RE = re.compile(r"^[A-Za-z0-9_-]{2,32}$")


def _usage_today(conn, day: str) -> dict[str, dict]:
    rows = conn.execute(
        "SELECT username, COALESCE(SUM(input_tokens),0) inp, COALESCE(SUM(output_tokens),0) outp, COALESCE(SUM(cache_read_tokens),0) cr, COALESCE(SUM(cache_write_tokens),0) cw, COALESCE(SUM(cost_micro),0) cost, COALESCE(SUM(charged),0) charged FROM usage_events WHERE day=? GROUP BY username",
        (day,),
    ).fetchall()
    return {r["username"]: r for r in rows}


def _usage_total(conn) -> dict[str, dict]:
    rows = conn.execute(
        "SELECT username, COALESCE(SUM(cost_micro),0) cost, COALESCE(SUM(charged),0) charged FROM usage_events GROUP BY username"
    ).fetchall()
    return {r["username"]: r for r in rows}


def _user_admin_dict(conn, r, today_usage: dict, total_usage: dict, day: str) -> dict:
    u = r["username"]
    tu = today_usage.get(u)
    tt = total_usage.get(u)
    chat_count = conn.execute("SELECT COUNT(*) c FROM chats WHERE username=?", (u,)).fetchone()["c"]
    return {
        "username": u,
        "displayName": r["display_name"],
        "role": r["role"],
        "balance": r["balance"],
        "disabled": bool(r["disabled"]),
        "disabledReason": r["disabled_reason"],
        "createdAt": r["created_at"],
        "chatCount": chat_count,
        "usage": {
            "inputTokens": tu["inp"] if tu else 0,
            "outputTokens": tu["outp"] if tu else 0,
            "cacheReadTokens": tu["cr"] if tu else 0,
            "cacheWriteTokens": tu["cw"] if tu else 0,
        },
        "spend": {
            "costToday": tu["cost"] if tu else 0,
            "chargedToday": tu["charged"] if tu else 0,
            "costTotal": tt["cost"] if tt else 0,
            "chargedTotal": tt["charged"] if tt else 0,
        },
    }


@router.get("/api/admin/users")
async def admin_users(request: Request):
    require_admin(request)
    day = today_str()
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM users ORDER BY created_at").fetchall()
        today_usage = _usage_today(conn, day)
        total_usage = _usage_total(conn)
        users = [_user_admin_dict(conn, r, today_usage, total_usage, day) for r in rows]
        usage_flat = {
            u["username"]: {"inputTokens": u["usage"]["inputTokens"], "outputTokens": u["usage"]["outputTokens"], "cacheReadTokens": u["usage"]["cacheReadTokens"]}
            for u in users
        }
        return {"users": users, "usage": usage_flat, "day": day}


@router.post("/api/admin/users")
async def admin_create_user(request: Request):
    require_admin(request)
    body = await request.json()
    username = str(body.get("username") or "").strip()
    display_name = str(body.get("displayName") or "").strip() or username
    password = str(body.get("password") or "")
    role = str(body.get("role") or "student")
    balance = int(body.get("balance") or 0)
    if not USERNAME_RE.match(username):
        raise ApiError(400, "用户名为 2–32 位字母、数字、下划线或短横线")
    if len(password) < 8:
        raise ApiError(400, "初始密码至少 8 位")
    if role not in ("student", "admin"):
        raise ApiError(400, "角色不合法")
    with get_db() as conn:
        if conn.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
            raise ApiError(409, "用户名已存在")
        conn.execute(
            "INSERT INTO users(username, password_hash, display_name, role, balance, created_at) VALUES(?,?,?,?,?,?)",
            (username, hash_password(password), display_name, role, balance, now_ms()),
        )
        if balance:
            conn.execute(
                "INSERT INTO ledger(username, kind, amount, note, created_at) VALUES(?,?,?,?,?)",
                (username, "adjust", balance, "管理员开户设置", now_ms()),
            )
    return {"ok": True}


@router.patch("/api/admin/users/{username}")
async def admin_patch_user(username: str, request: Request):
    admin = require_admin(request)
    body = await request.json()
    with get_db() as conn:
        row = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        if not row:
            raise ApiError(404, "账号不存在")
        sets, vals = [], []
        if "password" in body:
            pw = str(body.get("password") or "")
            if len(pw) < 8:
                raise ApiError(400, "新密码至少 8 位")
            sets.append("password_hash=?")
            vals.append(hash_password(pw))
            conn.execute("DELETE FROM sessions WHERE username=?", (username,))
        if "role" in body:
            if body["role"] not in ("student", "admin"):
                raise ApiError(400, "角色不合法")
            if body["role"] == "student" and row["role"] == "admin":
                if username == admin["username"]:
                    raise ApiError(400, "不能取消自己的管理员身份，请让另一位管理员操作")
                other_admins = conn.execute("SELECT COUNT(*) c FROM users WHERE role='admin' AND username<>?", (username,)).fetchone()["c"]
                if other_admins < 1:
                    raise ApiError(400, "至少要保留一个管理员")
            sets.append("role=?")
            vals.append(body["role"])
        if "displayName" in body:
            dn = str(body.get("displayName") or "").strip()
            if not dn or len(dn) > 32:
                raise ApiError(400, "显示名称需为 1–32 个字")
            sets.append("display_name=?")
            vals.append(dn)
        if "disabled" in body:
            if body["disabled"] and username == admin["username"]:
                raise ApiError(400, "不能停用自己的账号")
            if body["disabled"] and row["role"] == "admin":
                other_admins = conn.execute("SELECT COUNT(*) c FROM users WHERE role='admin' AND username<>? AND disabled=0", (username,)).fetchone()["c"]
                if other_admins < 1:
                    raise ApiError(400, "至少要保留一个可用的管理员")
            sets.append("disabled=?")
            vals.append(1 if body["disabled"] else 0)
            if body["disabled"]:
                reason = str(body.get("disabledReason") or "")[:200]
                sets.append("disabled_reason=?")
                vals.append(reason)
                conn.execute("DELETE FROM sessions WHERE username=?", (username,))
            else:
                sets.append("disabled_reason=?")
                vals.append("")
        if sets:
            vals.append(username)
            conn.execute(f"UPDATE users SET {', '.join(sets)} WHERE username=?", vals)
    return {"ok": True}


@router.post("/api/admin/users/{username}/balance")
async def admin_adjust_balance(username: str, request: Request):
    require_admin(request)
    body = await request.json()
    try:
        amount = int(body.get("amount") or 0)
    except (TypeError, ValueError):
        raise ApiError(400, "金额格式不正确")
    if amount == 0:
        raise ApiError(400, "金额要是不为 0 的数，扣钱写负数")
    kind = str(body.get("kind") or "")
    if kind not in ("topup", "adjust"):
        raise ApiError(400, "选一下是充值还是调整")
    note = str(body.get("note") or "").strip()[:80]
    with get_db() as conn:
        row = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        if not row:
            raise ApiError(404, "账号不存在")
        conn.execute("UPDATE users SET balance = balance + ? WHERE username=?", (amount, username))
        conn.execute(
            "INSERT INTO ledger(username, kind, amount, note, created_at) VALUES(?,?,?,?,?)",
            (username, kind, amount, note, now_ms()),
        )
        new_bal = conn.execute("SELECT balance FROM users WHERE username=?", (username,)).fetchone()["balance"]
    return {"ok": True, "balance": new_bal}


# ---- providers & models ----

def _provider_out(r) -> dict:
    key = r["api_key"] or ""
    keys = r.keys()
    return {
        "id": r["id"], "name": r["name"], "type": r["type"], "baseUrl": r["base_url"],
        "hasKey": bool(key), "apiKeyHint": ("••••" + key[-4:]) if len(key) >= 8 else ("••••" if key else ""),
        "markup": (r["markup"] if "markup" in keys else "") or "",
        "createdAt": r["created_at"],
    }


PROVIDER_TYPES = ("openai", "openai_responses", "anthropic", "mock")


def _norm_provider_markup(raw) -> str:
    s = str(raw if raw is not None else "").strip()
    if not s:
        return ""
    from decimal import Decimal, InvalidOperation

    try:
        d = Decimal(s)
    except (InvalidOperation, ValueError):
        raise ApiError(400, "接口倍率格式不正确")
    if not d.is_finite() or d < 0 or d > 100:
        raise ApiError(400, "接口倍率超出范围")
    return format(d.normalize(), "f")


@router.get("/api/admin/providers")
async def admin_providers(request: Request):
    require_admin(request)
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM providers ORDER BY created_at").fetchall()
        return {"providers": [_provider_out(r) for r in rows]}


@router.post("/api/admin/providers")
async def admin_create_provider(request: Request):
    require_admin(request)
    body = await request.json()
    name = str(body.get("name") or "").strip()[:60]
    ptype = str(body.get("type") or "openai").lower()
    base_url = str(body.get("baseUrl") or "").strip()[:500]
    api_key = str(body.get("apiKey") or "").strip()[:500]
    markup = _norm_provider_markup(body.get("markup"))
    if not name:
        raise ApiError(400, "接口名称不能为空")
    if ptype not in PROVIDER_TYPES:
        raise ApiError(400, "接口类型只支持 openai（OpenAI 兼容）、openai_responses（OpenAI Responses）、anthropic、mock（内置演示）")
    if ptype != "mock" and not base_url:
        raise ApiError(400, "请填写 Base URL")
    pid = "p_" + new_id()
    with get_db() as conn:
        conn.execute("INSERT INTO providers(id, name, type, base_url, api_key, markup, created_at) VALUES(?,?,?,?,?,?,?)",
                     (pid, name, ptype, base_url, api_key, markup, now_ms()))
        row = conn.execute("SELECT * FROM providers WHERE id=?", (pid,)).fetchone()
        return _provider_out(row)


@router.patch("/api/admin/providers/{provider_id}")
async def admin_patch_provider(provider_id: str, request: Request):
    require_admin(request)
    body = await request.json()
    with get_db() as conn:
        row = conn.execute("SELECT * FROM providers WHERE id=?", (provider_id,)).fetchone()
        if not row:
            raise ApiError(404, "接口不存在")
        sets, vals = [], []
        if "name" in body:
            sets.append("name=?")
            vals.append(str(body.get("name") or "").strip()[:60] or row["name"])
        if "type" in body:
            if body["type"] not in PROVIDER_TYPES:
                raise ApiError(400, "接口类型不合法")
            sets.append("type=?")
            vals.append(body["type"])
        if "baseUrl" in body:
            sets.append("base_url=?")
            vals.append(str(body.get("baseUrl") or "").strip()[:500])
        if "apiKey" in body and body.get("apiKey"):
            sets.append("api_key=?")
            vals.append(str(body.get("apiKey"))[:500])
        if "markup" in body:
            sets.append("markup=?")
            vals.append(_norm_provider_markup(body.get("markup")))
        if sets:
            vals.append(provider_id)
            conn.execute(f"UPDATE providers SET {', '.join(sets)} WHERE id=?", vals)
        row = conn.execute("SELECT * FROM providers WHERE id=?", (provider_id,)).fetchone()
        return _provider_out(row)


@router.delete("/api/admin/providers/{provider_id}")
async def admin_delete_provider(provider_id: str, request: Request):
    require_admin(request)
    with get_db() as conn:
        used = conn.execute("SELECT COUNT(*) c FROM models WHERE provider_id=?", (provider_id,)).fetchone()["c"]
        if used:
            raise ApiError(409, f"还有 {used} 个模型在使用这个接口，请先删除或改配那些模型")
        conn.execute("DELETE FROM providers WHERE id=?", (provider_id,))
    return {"ok": True}


def _model_out(conn, r) -> dict:
    prov = conn.execute("SELECT name, type FROM providers WHERE id=?", (r["provider_id"],)).fetchone()
    return {
        "id": r["id"], "label": r["label"], "providerId": r["provider_id"],
        "providerName": prov["name"] if prov else "（接口已删除）",
        "providerType": prov["type"] if prov else "",
        "upstreamName": r["upstream_name"], "enabled": bool(r["enabled"]),
        "defaultEffort": r["default_effort"], "lockedEffort": r["locked_effort"],
        "supportsReasoning": bool(r["supports_reasoning"]),
        "prices": {
            "input": r["price_input"], "output": r["price_output"],
            "cacheRead": r["price_cache_read"], "cacheWrite5m": r["price_cache_write5m"],
            "cacheWrite1h": r["price_cache_write1h"],
        },
        "createdAt": r["created_at"],
    }


def _norm_price(v, name: str) -> str:
    s = str(v if v not in (None, "") else "0").strip()
    try:
        d = to_decimal(s)
    except Exception:
        raise ApiError(400, f"{name} 价格格式不正确")
    if d < 0:
        raise ApiError(400, f"{name} 价格不能为负")
    return s


@router.get("/api/admin/models")
async def admin_models(request: Request):
    require_admin(request)
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM models ORDER BY sort, created_at").fetchall()
        provs = conn.execute("SELECT * FROM providers ORDER BY created_at").fetchall()
        return {
            "models": [_model_out(conn, r) for r in rows],
            "providers": [_provider_out(p) for p in provs],
            "markup": get_setting(conn, "markup", "1"),
            "defaults": {
                "general": {"model": get_setting(conn, "general_default_model", ""), "effort": get_setting(conn, "general_default_effort", "high")},
            },
            "registration": {
                "open": get_setting(conn, "registration_open", "1") == "1",
                "requireInvite": get_setting(conn, "require_invite", "0") == "1",
                "registerGift": int(get_setting(conn, "register_gift", "0") or 0),
            },
            "search": _search_settings_out(conn),
        }


def _search_settings_out(conn) -> dict:
    key = get_setting(conn, "deepseek_search_api_key", "") or ""
    return {
        "deepseekApiKeySet": bool(key),
        "deepseekApiKeyHint": ("••••" + key[-4:]) if len(key) >= 8 else ("••••" if key else ""),
        "deepseekApiBase": get_setting(conn, "deepseek_search_base_url", "https://api.deepseek.com") or "https://api.deepseek.com",
        "deepseekNativeTools": get_setting(conn, "deepseek_native_tools", "1") == "1",
    }


def _apply_model_fields(body: dict, current: dict | None = None) -> dict:
    out: dict = {}
    if "label" in body or current is None:
        out["label"] = str(body.get("label") or "").strip()[:60]
        if not out["label"]:
            raise ApiError(400, "模型显示名不能为空")
    if "providerId" in body or current is None:
        out["provider_id"] = str(body.get("providerId") or "")
        if not out["provider_id"]:
            raise ApiError(400, "请选择接口")
    if "upstreamName" in body or current is None:
        out["upstream_name"] = str(body.get("upstreamName") or "").strip()[:200]
    if "enabled" in body:
        out["enabled"] = 1 if body["enabled"] else 0
    if "supportsReasoning" in body:
        out["supports_reasoning"] = 1 if body["supportsReasoning"] else 0
    if "defaultEffort" in body:
        eff = str(body.get("defaultEffort") or "")
        if eff and eff not in config.EFFORTS:
            raise ApiError(400, "默认推理强度不合法")
        out["default_effort"] = eff
    if "lockedEffort" in body:
        eff = str(body.get("lockedEffort") or "")
        if eff and eff not in config.EFFORTS:
            raise ApiError(400, "锁定推理强度不合法")
        out["locked_effort"] = eff
    prices = body.get("prices")
    if isinstance(prices, dict):
        for key, col in (("input", "price_input"), ("output", "price_output"), ("cacheRead", "price_cache_read"),
                         ("cacheWrite5m", "price_cache_write5m"), ("cacheWrite1h", "price_cache_write1h")):
            if key in prices:
                out[col] = _norm_price(prices[key], key)
    return out


@router.post("/api/admin/models")
async def admin_create_model(request: Request):
    require_admin(request)
    body = await request.json()
    fields = _apply_model_fields(body)
    mid = str(body.get("id") or ("m_" + new_id())).strip()
    if not re.match(r"^[A-Za-z0-9_-]{1,40}$", mid):
        raise ApiError(400, "模型 ID 只能包含字母、数字、下划线和短横线")
    with get_db() as conn:
        if conn.execute("SELECT 1 FROM models WHERE id=?", (mid,)).fetchone():
            raise ApiError(409, "模型 ID 已存在")
        if not conn.execute("SELECT 1 FROM providers WHERE id=?", (fields.get("provider_id"),)).fetchone():
            raise ApiError(400, "接口不存在")
        conn.execute(
            """INSERT INTO models(id, label, provider_id, upstream_name, enabled, sort, default_effort, locked_effort,
                supports_reasoning, price_input, price_output, price_cache_read, price_cache_write5m, price_cache_write1h, created_at)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                mid, fields.get("label", ""), fields.get("provider_id", ""), fields.get("upstream_name", ""),
                fields.get("enabled", 1), 0, fields.get("default_effort", ""), fields.get("locked_effort", ""),
                fields.get("supports_reasoning", 0), fields.get("price_input", "0"), fields.get("price_output", "0"),
                fields.get("price_cache_read", "0"), fields.get("price_cache_write5m", "0"), fields.get("price_cache_write1h", "0"),
                now_ms(),
            ),
        )
        row = conn.execute("SELECT * FROM models WHERE id=?", (mid,)).fetchone()
        return _model_out(conn, row)


@router.patch("/api/admin/models/{model_id}")
async def admin_patch_model(model_id: str, request: Request):
    require_admin(request)
    body = await request.json()
    with get_db() as conn:
        row = conn.execute("SELECT * FROM models WHERE id=?", (model_id,)).fetchone()
        if not row:
            raise ApiError(404, "模型不存在")
        fields = _apply_model_fields(body, {k: row[k] for k in row.keys()})
        if "provider_id" in fields and not conn.execute("SELECT 1 FROM providers WHERE id=?", (fields["provider_id"],)).fetchone():
            raise ApiError(400, "接口不存在")
        if fields:
            sets = ", ".join(f"{k}=?" for k in fields)
            conn.execute(f"UPDATE models SET {sets} WHERE id=?", list(fields.values()) + [model_id])
        row = conn.execute("SELECT * FROM models WHERE id=?", (model_id,)).fetchone()
        return _model_out(conn, row)


@router.delete("/api/admin/models/{model_id}")
async def admin_delete_model(model_id: str, request: Request):
    require_admin(request)
    with get_db() as conn:
        row = conn.execute("SELECT * FROM models WHERE id=?", (model_id,)).fetchone()
        if not row:
            raise ApiError(404, "模型不存在")
        conn.execute("DELETE FROM models WHERE id=?", (model_id,))
        assert True
        if get_setting(conn, "general_default_model", "") == model_id:
            nxt = conn.execute("SELECT id FROM models WHERE enabled=1 ORDER BY sort, created_at LIMIT 1").fetchone()
            set_setting(conn, "general_default_model", nxt["id"] if nxt else "")
    return {"ok": True}


@router.post("/api/admin/models/{model_id}/test")
async def admin_test_model(model_id: str, request: Request):
    require_admin(request)
    from ..services import providers

    with get_db() as conn:
        row = conn.execute("SELECT * FROM models WHERE id=?", (model_id,)).fetchone()
        if not row:
            raise ApiError(404, "模型不存在")
        model_row = {k: row[k] for k in row.keys()}
        prow = conn.execute("SELECT * FROM providers WHERE id=?", (model_row["provider_id"],)).fetchone()
        if not prow:
            raise ApiError(400, "接口不存在")
        provider_row = {k: prow[k] for k in prow.keys()}
    adapter = providers.create_adapter(provider_row, model_row)
    adapter.system("你是连通性测试助手，只回复 OK。")
    adapter.add_user("请回复 OK")
    text = ""
    usage = None
    try:
        async for ev in adapter.stream([], "low"):
            if ev.get("type") == "text":
                text += ev["text"]
            elif ev.get("type") == "usage":
                usage = ev["usage"]
            if len(text) > 200:
                break
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "message": f"调用失败：{type(e).__name__}: {e}"}
    return {"ok": True, "message": f"调用成功：{text.strip()[:80] or '（无文本输出）'}", "usage": usage}


@router.post("/api/admin/models/reorder")
async def admin_reorder_models(request: Request):
    require_admin(request)
    body = await request.json()
    ids = body.get("ids")
    if not isinstance(ids, list) or not ids:
        raise ApiError(400, "缺少模型顺序")
    with get_db() as conn:
        rows = conn.execute("SELECT id FROM models ORDER BY sort, created_at").fetchall()
        existing = [r["id"] for r in rows]
        wanted = [str(x) for x in ids]
        ordered = [mid for mid in wanted if mid in existing]
        ordered += [mid for mid in existing if mid not in ordered]
        for i, mid in enumerate(ordered):
            conn.execute("UPDATE models SET sort=? WHERE id=?", (i, mid))
    return {"ok": True}


@router.put("/api/admin/config")
async def admin_config(request: Request):
    require_admin(request)
    body = await request.json()
    with get_db() as conn:
        if "markup" in body:
            try:
                m = float(body["markup"])
            except (TypeError, ValueError):
                raise ApiError(400, "售价倍率格式不正确")
            if m < 0 or m > 100:
                raise ApiError(400, "售价倍率超出范围")
            set_setting(conn, "markup", str(m))
        if "registrationOpen" in body:
            set_setting(conn, "registration_open", "1" if body["registrationOpen"] else "0")
        if "requireInvite" in body:
            set_setting(conn, "require_invite", "1" if body["requireInvite"] else "0")
        if "registerGift" in body:
            set_setting(conn, "register_gift", str(int(body["registerGift"] or 0)))
        if "generalDefaultModel" in body:
            if not conn.execute("SELECT 1 FROM models WHERE id=?", (str(body["generalDefaultModel"]),)).fetchone():
                raise ApiError(400, "默认模型不存在")
            set_setting(conn, "general_default_model", str(body["generalDefaultModel"]))
        if "generalDefaultEffort" in body:
            if body["generalDefaultEffort"] not in config.EFFORTS:
                raise ApiError(400, "默认推理强度不合法")
            set_setting(conn, "general_default_effort", str(body["generalDefaultEffort"]))
        if body.get("deepseekApiKeyClear"):
            set_setting(conn, "deepseek_search_api_key", "")
        if "deepseekApiKey" in body:
            k = str(body.get("deepseekApiKey") or "").strip()
            if k:
                set_setting(conn, "deepseek_search_api_key", k[:300])
        if "deepseekApiBase" in body:
            u = str(body.get("deepseekApiBase") or "").strip()[:200]
            if u and not re.match(r"^https?://", u):
                raise ApiError(400, "DeepSeek 接口地址需要以 http:// 或 https:// 开头")
            set_setting(conn, "deepseek_search_base_url", u or "https://api.deepseek.com")
        if "deepseekNativeTools" in body:
            set_setting(conn, "deepseek_native_tools", "1" if body["deepseekNativeTools"] else "0")
    return {"ok": True}


# ---- site & manual ----

def _site_payload(conn) -> dict:
    manual_raw = get_setting(conn, "manual", "")
    manual = None
    if manual_raw:
        try:
            manual = json.loads(manual_raw)
        except Exception:
            manual = None
    if not isinstance(manual, dict) or not isinstance(manual.get("tabs"), list) or not manual["tabs"]:
        manual = DEFAULT_MANUAL
    return {
        "brandName": get_setting(conn, "site_name", "TF AI") or "TF AI",
        "brandIconUrl": get_setting(conn, "site_icon_url", ""),
        "manual": manual,
        "terms": get_setting(conn, "terms", ""),
        "recharge": {
            "enabled": get_setting(conn, "recharge_enabled", "0") == "1",
            "note": get_setting(conn, "recharge_note", ""),
        },
    }


def _clean_manual(raw) -> dict:
    if not isinstance(raw, dict) or not isinstance(raw.get("tabs"), list):
        raise ApiError(400, "手册格式不正确")
    tabs_in = raw["tabs"]
    if len(tabs_in) > 12:
        raise ApiError(400, "手册最多 12 个标签页")
    tabs_out = []
    for tab in tabs_in:
        if not isinstance(tab, dict):
            continue
        title = str(tab.get("title") or "").strip()[:30]
        if not title:
            raise ApiError(400, "手册标签页标题不能为空")
        blocks_out = []
        for blk in (tab.get("blocks") or [])[:60]:
            if not isinstance(blk, dict):
                continue
            btype = blk.get("type")
            if btype == "para":
                text = str(blk.get("text") or "").strip()
                if not text:
                    continue
                if len(text) > 4000:
                    raise ApiError(400, "段落最多 4000 字")
                blocks_out.append({"type": "para", "text": text})
            elif btype == "card":
                t2 = str(blk.get("title") or "").strip()[:80]
                text = str(blk.get("text") or "").strip()
                if not t2 and not text:
                    continue
                if len(text) > 4000:
                    raise ApiError(400, "卡片内容最多 4000 字")
                blocks_out.append({"type": "card", "title": t2, "text": text})
            elif btype == "cards":
                items_out = []
                for it in (blk.get("items") or [])[:40]:
                    if not isinstance(it, dict):
                        continue
                    t2 = str(it.get("title") or "").strip()[:80]
                    text = str(it.get("text") or "").strip()
                    if not t2 and not text:
                        continue
                    if len(text) > 4000:
                        raise ApiError(400, "卡片内容最多 4000 字")
                    items_out.append({"title": t2, "text": text})
                if items_out:
                    blocks_out.append({"type": "cards", "items": items_out})
        tabs_out.append({"title": title, "blocks": blocks_out})
    if not tabs_out:
        raise ApiError(400, "手册至少需要一个标签页")
    return {"tabs": tabs_out}


@router.get("/api/site")
async def public_site():
    with get_db() as conn:
        return _site_payload(conn)


@router.put("/api/admin/site")
async def admin_save_site(request: Request):
    require_admin(request)
    body = await request.json()
    with get_db() as conn:
        if "brandName" in body:
            name = str(body.get("brandName") or "").strip()
            if not name or len(name) > 40:
                raise ApiError(400, "站点名称需为 1–40 个字")
            set_setting(conn, "site_name", name)
        if "brandIconUrl" in body:
            url = str(body.get("brandIconUrl") or "").strip()
            if len(url) > 500:
                raise ApiError(400, "图标地址过长")
            if url and not (url.startswith("/") or re.match(r"^https?://", url) or url.startswith("data:image/")):
                raise ApiError(400, "图标地址需为 http(s) 链接、站内路径或上传图片")
            set_setting(conn, "site_icon_url", url)
        if "manual" in body:
            manual = _clean_manual(body.get("manual"))
            set_setting(conn, "manual", json.dumps(manual, ensure_ascii=False))
        if "terms" in body:
            terms = str(body.get("terms") or "")
            if len(terms) > 20000:
                raise ApiError(400, "用户协议最多 20000 字")
            set_setting(conn, "terms", terms)
        return _site_payload(conn)


SITE_ICON_DIR = config.DATA_DIR / "site"


@router.post("/api/admin/site/icon")
async def admin_upload_site_icon(request: Request):
    require_admin(request)
    try:
        form = await request.form()
    except Exception:
        raise ApiError(400, "上传格式不正确")
    file = form.get("file")
    if file is None or not hasattr(file, "read"):
        raise ApiError(400, "缺少图片文件")
    data = await file.read()
    if not data:
        raise ApiError(400, "图片为空")
    if len(data) > 2 * 1024 * 1024:
        raise ApiError(400, "图标不能超过 2 MB")
    fname = str(getattr(file, "filename", "") or "icon")
    ext = (fname.rsplit(".", 1)[-1].lower() if "." in fname else "png")
    if ext not in ("png", "jpg", "jpeg", "webp", "gif", "svg", "ico", "avif"):
        raise ApiError(400, "图标格式只支持 PNG、JPG、WebP、GIF、SVG、ICO")
    SITE_ICON_DIR.mkdir(parents=True, exist_ok=True)
    for old_file in SITE_ICON_DIR.glob("icon.*"):
        try:
            old_file.unlink()
        except OSError:
            pass
    target = SITE_ICON_DIR / f"icon.{ext}"
    target.write_bytes(data)
    url = f"/site/icon?v={now_ms()}"
    with get_db() as conn:
        set_setting(conn, "site_icon_url", url)
    return {"url": url}


@router.get("/site/icon")
async def public_site_icon():
    if SITE_ICON_DIR.is_dir():
        for p in sorted(SITE_ICON_DIR.glob("icon.*")):
            mime = {"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "webp": "image/webp",
                    "gif": "image/gif", "svg": "image/svg+xml", "ico": "image/x-icon", "avif": "image/avif"}.get(p.suffix.lstrip(".").lower(), "application/octet-stream")
            return FileResponse(str(p), media_type=mime)
    raise ApiError(404, "未设置站点图标")


# ---- audit ----

@router.get("/api/admin/audit/users")
async def audit_users(request: Request, q: str = ""):
    require_admin(request)
    query = (q or "").strip().lower()
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM users ORDER BY created_at").fetchall()
        out = []
        for r in rows:
            if query and query not in r["username"].lower() and query not in (r["display_name"] or "").lower():
                continue
            u = r["username"]
            chat_count = conn.execute("SELECT COUNT(*) c FROM chats WHERE username=?", (u,)).fetchone()["c"]
            agg = conn.execute(
                "SELECT COUNT(*) calls, COALESCE(SUM(input_tokens),0) inp, COALESCE(SUM(output_tokens),0) outp, COALESCE(SUM(cache_read_tokens),0) cr, COALESCE(SUM(cost_micro),0) cost, COALESCE(SUM(charged),0) charged FROM usage_events WHERE username=?",
                (u,),
            ).fetchone()
            out.append({
                "username": u, "displayName": r["display_name"], "role": r["role"],
                "balance": r["balance"],
                "chatCount": chat_count, "calls": agg["calls"], "inputTokens": agg["inp"], "outputTokens": agg["outp"],
                "cacheReadTokens": agg["cr"], "costMicro": agg["cost"], "chargedMicro": agg["charged"],
            })
        return {"users": out}


@router.get("/api/admin/audit/chats")
async def audit_chats(request: Request, username: str = "", q: str = ""):
    require_admin(request)
    username = (username or "").strip()
    query = (q or "").strip()
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
            raise ApiError(404, "账号不存在")
        if query:
            like = f"%{query}%"
            rows = conn.execute(
                "SELECT * FROM chats WHERE username=? AND (title LIKE ? OR id IN (SELECT chat_id FROM messages WHERE parts LIKE ?)) ORDER BY updated_at DESC",
                (username, like, like),
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM chats WHERE username=? ORDER BY updated_at DESC", (username,)).fetchall()
        out = []
        for r in rows:
            agg = conn.execute(
                "SELECT COALESCE(SUM(input_tokens),0) inp, COALESCE(SUM(output_tokens),0) outp, COALESCE(SUM(cache_read_tokens),0) cr, COALESCE(SUM(cost_micro),0) cost, COALESCE(SUM(charged),0) charged, COUNT(*) calls FROM usage_events WHERE chat_id=?",
                (r["id"],),
            ).fetchone()
            mcount = conn.execute("SELECT COUNT(*) c FROM messages WHERE chat_id=?", (r["id"],)).fetchone()["c"]
            d = cs.chat_public(r)
            d.update({
                "messageCount": mcount, "inputTokens": agg["inp"], "outputTokens": agg["outp"],
                "cacheReadTokens": agg["cr"], "costMicro": agg["cost"], "chargedMicro": agg["charged"], "calls": agg["calls"],
            })
            out.append(d)
        return {"username": username, "chats": out}


@router.get("/api/admin/audit/chats/{chat_id}")
async def audit_chat_detail(chat_id: str, request: Request, username: str = ""):
    require_admin(request)
    with get_db() as conn:
        chat = conn.execute("SELECT * FROM chats WHERE id=?", (chat_id,)).fetchone()
        if not chat:
            raise ApiError(404, "找不到该对话")
        owner = chat["username"]
        if username and owner != username:
            raise ApiError(404, "该对话不属于这个账号")
        path = cs.load_path(conn, chat_id)
        branches = cs.branches_for_path(conn, chat_id, path)
        praised = {r["message_id"] for r in conn.execute("SELECT message_id FROM praises WHERE chat_id=?", (chat_id,)).fetchall()}
        feedback_map = {r["message_id"]: r["rating"] for r in conn.execute("SELECT message_id, rating FROM message_feedback WHERE chat_id=?", (chat_id,)).fetchall()}
        messages = [cs.msg_dict(m, praised=(m["id"] in praised), feedback=feedback_map.get(m["id"])) for m in path]
        agg = conn.execute(
            "SELECT COALESCE(SUM(input_tokens),0) inp, COALESCE(SUM(output_tokens),0) outp, COALESCE(SUM(cache_read_tokens),0) cr, COALESCE(SUM(cache_write_tokens),0) cw, COALESCE(SUM(cache_miss_tokens),0) cm, COALESCE(SUM(cost_micro),0) cost, COALESCE(SUM(charged),0) charged, COUNT(*) calls FROM usage_events WHERE chat_id=?",
            (chat_id,),
        ).fetchone()
        by_msg_rows = conn.execute(
            "SELECT message_id, COALESCE(SUM(input_tokens),0) inp, COALESCE(SUM(output_tokens),0) outp, COALESCE(SUM(cache_read_tokens),0) cr, COALESCE(SUM(cache_write_tokens),0) cw, COALESCE(SUM(cache_miss_tokens),0) cm, COALESCE(SUM(cost_micro),0) cost, COALESCE(SUM(charged),0) charged, COUNT(*) calls FROM usage_events WHERE chat_id=? GROUP BY message_id",
            (chat_id,),
        ).fetchall()
        usage_by_msg = {
            r["message_id"]: {
                "inputTokens": r["inp"], "outputTokens": r["outp"], "cacheReadTokens": r["cr"],
                "cacheWriteTokens": r["cw"], "cacheMissTokens": r["cm"], "costMicro": r["cost"], "chargedMicro": r["charged"], "calls": r["calls"],
            }
            for r in by_msg_rows
        }
        events = conn.execute("SELECT * FROM usage_events WHERE chat_id=? ORDER BY created_at, id", (chat_id,)).fetchall()
        return {
            "owner": owner,
            "chat": cs.chat_public(chat),
            "messages": messages,
            "branches": branches,
            "totals": {
                "inputTokens": agg["inp"], "outputTokens": agg["outp"], "cacheReadTokens": agg["cr"],
                "cacheWriteTokens": agg["cw"], "cacheMissTokens": agg["cm"], "costMicro": agg["cost"],
                "chargedMicro": agg["charged"], "calls": agg["calls"],
            },
            "usageByMessage": {k: v for k, v in usage_by_msg.items() if k},
            "events": [
                {"messageId": e["message_id"], "modelId": e["model_id"], "kind": e["kind"], "inputTokens": e["input_tokens"],
                 "outputTokens": e["output_tokens"], "cacheReadTokens": e["cache_read_tokens"], "cacheWriteTokens": e["cache_write_tokens"],
                 "cacheMissTokens": e["cache_miss_tokens"], "costMicro": e["cost_micro"], "chargedMicro": e["charged"], "day": e["day"], "createdAt": e["created_at"]}
                for e in events
            ],
        }


# ---- risk reports & answer feedback ----

@router.get("/api/admin/risk-reports")
async def admin_risk_reports(request: Request, limit: int = 100):
    require_admin(request)
    lim = max(1, min(int(limit or 100), 200))
    with get_db() as conn:
        rows = conn.execute(
            "SELECT r.*, c.title AS chat_title, u.display_name AS display_name FROM risk_reports r "
            "LEFT JOIN chats c ON c.id=r.chat_id LEFT JOIN users u ON u.username=r.username "
            "ORDER BY r.created_at DESC, r.id DESC LIMIT ?",
            (lim,),
        ).fetchall()
        reports = [
            {
                "id": r["id"], "username": r["username"], "displayName": r["display_name"] or r["username"],
                "chatId": r["chat_id"], "chatTitle": r["chat_title"] or "", "messageId": r["message_id"],
                "category": r["category"], "evidence": r["evidence"], "createdAt": r["created_at"],
            }
            for r in rows
        ]
        return {"reports": reports}


@router.get("/api/admin/feedback")
async def admin_feedback(request: Request, limit: int = 100):
    require_admin(request)
    lim = max(1, min(int(limit or 100), 200))
    with get_db() as conn:
        rows = conn.execute(
            "SELECT f.*, c.title AS chat_title, u.display_name AS display_name, m.parts AS msg_parts FROM message_feedback f "
            "LEFT JOIN chats c ON c.id=f.chat_id LEFT JOIN users u ON u.username=f.username "
            "LEFT JOIN messages m ON m.id=f.message_id "
            "ORDER BY f.updated_at DESC LIMIT ?",
            (lim,),
        ).fetchall()
        items = []
        for r in rows:
            preview = cs.parts_plain_text(json_loads(r["msg_parts"], []))[:160]
            items.append({
                "messageId": r["message_id"], "chatId": r["chat_id"], "chatTitle": r["chat_title"] or "",
                "username": r["username"], "displayName": r["display_name"] or r["username"],
                "rating": r["rating"], "preview": preview, "updatedAt": r["updated_at"],
            })
        counts = conn.execute("SELECT rating, COUNT(*) c FROM message_feedback GROUP BY rating").fetchall()
        by = {r["rating"]: r["c"] for r in counts}
        return {"items": items, "up": by.get("up", 0), "down": by.get("down", 0)}


@router.get("/api/admin/recharge")
async def admin_recharge_settings(request: Request):
    require_admin(request)
    with get_db() as conn:
        return {
            "enabled": get_setting(conn, "recharge_enabled", "0") == "1",
            "note": get_setting(conn, "recharge_note", ""),
        }


@router.put("/api/admin/recharge")
async def admin_save_recharge_settings(request: Request):
    require_admin(request)
    body = await request.json()
    with get_db() as conn:
        if "enabled" in body:
            set_setting(conn, "recharge_enabled", "1" if body["enabled"] else "0")
        if "note" in body:
            note = str(body.get("note") or "")
            if len(note) > 20000:
                raise ApiError(400, "充值说明最多 20000 字")
            set_setting(conn, "recharge_note", note)
        return {
            "enabled": get_setting(conn, "recharge_enabled", "0") == "1",
            "note": get_setting(conn, "recharge_note", ""),
        }


# ---- notices ----

@router.get("/api/admin/notices")
async def admin_notices(request: Request):
    require_admin(request)
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM notices ORDER BY at DESC LIMIT 100").fetchall()
        return [{"id": r["id"], "title": r["title"], "body": r["body"], "username": r["username"], "at": r["at"], "retractedAt": r["retracted_at"]} for r in rows]


@router.post("/api/admin/notices")
async def admin_create_notice(request: Request):
    require_admin(request)
    body = await request.json()
    title = str(body.get("title") or "").strip()[:80]
    text = str(body.get("body") or "").strip()[:4000]
    username = body.get("username")
    if not title:
        raise ApiError(400, "公告标题不能为空")
    if not text:
        raise ApiError(400, "公告内容不能为空")
    username = str(username).strip() if username else None
    if username:
        with get_db() as conn:
            if not conn.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
                raise ApiError(400, "找不到这个账号")
    nid = "n_" + new_id()
    with get_db() as conn:
        conn.execute("INSERT INTO notices(id, title, body, username, at) VALUES(?,?,?,?,?)", (nid, title, text, username, now_ms()))
    return {"id": nid}


@router.post("/api/admin/notices/{notice_id}/retract")
async def admin_retract_notice(notice_id: str, request: Request):
    require_admin(request)
    with get_db() as conn:
        conn.execute("UPDATE notices SET retracted_at=? WHERE id=?", (now_ms(), notice_id))
    return {"ok": True}


@router.get("/api/notices")
async def user_notices(request: Request):
    user = get_current_user(request)
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM notices WHERE retracted_at IS NULL AND (username IS NULL OR username=?) ORDER BY at DESC LIMIT 50",
            (user["username"],),
        ).fetchall()
        reads = {r["notice_id"] for r in conn.execute("SELECT notice_id FROM notice_reads WHERE username=?", (user["username"],)).fetchall()}
        notices = [
            {"id": r["id"], "title": r["title"], "body": r["body"], "at": r["at"], "broadcast": r["username"] is None, "read": r["id"] in reads}
            for r in rows
        ]
        unread = sum(1 for n in notices if not n["read"])
        return {"notices": notices, "unread": unread}


@router.post("/api/notices/read")
async def read_notices(request: Request):
    user = get_current_user(request)
    body = await request.json()
    up_to = str(body.get("upTo") or "")
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id FROM notices WHERE retracted_at IS NULL AND (username IS NULL OR username=?) AND at <= COALESCE((SELECT at FROM notices WHERE id=?), 9e18)",
            (user["username"], up_to),
        ).fetchall()
        for r in rows:
            conn.execute("INSERT OR IGNORE INTO notice_reads(notice_id, username, read_at) VALUES(?,?,?)", (r["id"], user["username"], now_ms()))
    return {"ok": True}


# ---- invites ----

def _parse_custom_code(raw) -> str:
    """自定义邀请码 / 兑换码：去空格转大写，3–32 位字母数字下划线短横线；留空返回空串（随机生成）。"""
    code = str(raw or "").strip()
    if not code:
        return ""
    code = code.upper()
    if not re.match(r"^[A-Z0-9_-]{3,32}$", code):
        raise ApiError(400, "自定义码需为 3–32 位字母、数字、下划线或短横线")
    return code


def _random_code(prefix: str) -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    return prefix + "".join(secrets.choice(alphabet) for _ in range(8))


def _invite_out(r) -> dict:
    return {
        "code": r["code"], "maxUses": r["max_uses"], "uses": r["uses"],
        "gift": r["gift"], "note": r["note"], "expiresAt": r["expires_at"], "revoked": bool(r["revoked"]),
        "usedBy": json_loads(r["used_by"], []), "createdAt": r["created_at"],
    }


@router.get("/api/admin/invites")
async def admin_invites(request: Request):
    require_admin(request)
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM invites ORDER BY created_at DESC").fetchall()
        return [_invite_out(r) for r in rows]


@router.post("/api/admin/invites")
async def admin_create_invite(request: Request):
    require_admin(request)
    body = await request.json()
    try:
        max_uses = int(body.get("maxUses") or 1)
    except (TypeError, ValueError):
        max_uses = 0
    if max_uses < 1:
        raise ApiError(400, "人数上限要是正整数")
    gift = int(body.get("gift") or 0)
    if gift < 0:
        raise ApiError(400, "赠送金额不对")
    note = str(body.get("note") or "").strip()[:80]
    expires_at = body.get("expiresAt")
    if expires_at is not None:
        try:
            expires_at = int(expires_at)
        except (TypeError, ValueError):
            raise ApiError(400, "有效期格式不正确")
    custom_code = _parse_custom_code(body.get("code"))
    with get_db() as conn:
        if custom_code:
            if conn.execute("SELECT 1 FROM invites WHERE code=?", (custom_code,)).fetchone():
                raise ApiError(409, "邀请码已存在")
            code = custom_code
        else:
            code = _random_code("XZ")
            while conn.execute("SELECT 1 FROM invites WHERE code=?", (code,)).fetchone():
                code = _random_code("XZ")
        conn.execute(
            "INSERT INTO invites(code, max_uses, gift, note, expires_at, created_at) VALUES(?,?,?,?,?,?)",
            (code, max_uses, gift, note, expires_at, now_ms()),
        )
        row = conn.execute("SELECT * FROM invites WHERE code=?", (code,)).fetchone()
        return _invite_out(row)


@router.delete("/api/admin/invites/{code}")
async def admin_revoke_invite(code: str, request: Request):
    require_admin(request)
    with get_db() as conn:
        conn.execute("UPDATE invites SET revoked=1 WHERE code=?", (code,))
    return {"ok": True}


# ---- redeem codes (兑换码：注册后兑换余额) ----

def _redeem_out(r) -> dict:
    return {
        "code": r["code"], "amount": r["amount"], "maxUses": r["max_uses"], "uses": r["uses"],
        "note": r["note"], "expiresAt": r["expires_at"], "revoked": bool(r["revoked"]),
        "usedBy": json_loads(r["used_by"], []), "createdAt": r["created_at"],
    }


@router.get("/api/admin/redeem-codes")
async def admin_redeem_codes(request: Request):
    require_admin(request)
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM redeem_codes ORDER BY created_at DESC").fetchall()
        return [_redeem_out(r) for r in rows]


@router.post("/api/admin/redeem-codes")
async def admin_create_redeem_code(request: Request):
    require_admin(request)
    body = await request.json()
    try:
        amount = int(body.get("amount") or 0)
    except (TypeError, ValueError):
        amount = 0
    if amount <= 0:
        raise ApiError(400, "面额要是大于 0 的金额")
    try:
        max_uses = int(body.get("maxUses") or 1)
    except (TypeError, ValueError):
        max_uses = 0
    if max_uses < 1:
        raise ApiError(400, "人数上限要是正整数")
    note = str(body.get("note") or "").strip()[:80]
    expires_at = body.get("expiresAt")
    if expires_at is not None:
        try:
            expires_at = int(expires_at)
        except (TypeError, ValueError):
            raise ApiError(400, "有效期格式不正确")
    custom_code = _parse_custom_code(body.get("code"))
    with get_db() as conn:
        if custom_code:
            if conn.execute("SELECT 1 FROM redeem_codes WHERE code=?", (custom_code,)).fetchone():
                raise ApiError(409, "兑换码已存在")
            code = custom_code
        else:
            code = _random_code("DH")
            while conn.execute("SELECT 1 FROM redeem_codes WHERE code=?", (code,)).fetchone():
                code = _random_code("DH")
        conn.execute(
            "INSERT INTO redeem_codes(code, amount, max_uses, note, expires_at, created_at) VALUES(?,?,?,?,?,?)",
            (code, amount, max_uses, note, expires_at, now_ms()),
        )
        row = conn.execute("SELECT * FROM redeem_codes WHERE code=?", (code,)).fetchone()
        return _redeem_out(row)


@router.delete("/api/admin/redeem-codes/{code}")
async def admin_revoke_redeem_code(code: str, request: Request):
    require_admin(request)
    with get_db() as conn:
        row = conn.execute("SELECT 1 FROM redeem_codes WHERE code=?", (code,)).fetchone()
        if not row:
            raise ApiError(404, "兑换码不存在")
        conn.execute("UPDATE redeem_codes SET revoked=1 WHERE code=?", (code,))
    return {"ok": True}


# ---- third-party login: TouchFish Auth (OIDC) ----

def _tf_auth_out(conn, request: Request) -> dict:
    secret = get_setting(conn, "tf_auth_client_secret", "") or ""
    override = get_setting(conn, "tf_auth_redirect_uri", "") or ""
    auto = str(request.base_url).rstrip("/") + "/auth/touchfish/callback"
    return {
        "enabled": get_setting(conn, "tf_auth_enabled", "0") == "1",
        "baseUrl": get_setting(conn, "tf_auth_base_url", "") or "",
        "clientId": get_setting(conn, "tf_auth_client_id", "") or "",
        "hasSecret": bool(secret),
        "secretHint": ("••••" + secret[-4:]) if len(secret) >= 8 else ("••••" if secret else ""),
        "scopes": get_setting(conn, "tf_auth_scopes", "") or "openid profile email",
        "allowRegister": get_setting(conn, "tf_auth_allow_register", "1") == "1",
        "redirectUri": override,
        "callbackUrl": auto,
        "effectiveRedirectUri": override or auto,
    }


@router.get("/api/admin/auth")
async def admin_auth_settings(request: Request):
    require_admin(request)
    with get_db() as conn:
        return _tf_auth_out(conn, request)


@router.put("/api/admin/auth")
async def admin_save_auth_settings(request: Request):
    require_admin(request)
    body = await request.json()
    with get_db() as conn:
        if "enabled" in body:
            set_setting(conn, "tf_auth_enabled", "1" if body["enabled"] else "0")
        if "baseUrl" in body:
            u = str(body.get("baseUrl") or "").strip().rstrip("/")[:300]
            if u and not re.match(r"^https?://", u):
                raise ApiError(400, "TouchFish Auth 地址需要以 http:// 或 https:// 开头")
            set_setting(conn, "tf_auth_base_url", u)
        if "clientId" in body:
            set_setting(conn, "tf_auth_client_id", str(body.get("clientId") or "").strip()[:128])
        if body.get("clearSecret"):
            set_setting(conn, "tf_auth_client_secret", "")
        if "clientSecret" in body:
            s = str(body.get("clientSecret") or "").strip()
            if s:
                set_setting(conn, "tf_auth_client_secret", s[:300])
        if "scopes" in body:
            sc = str(body.get("scopes") or "").strip()[:200] or "openid profile email"
            set_setting(conn, "tf_auth_scopes", sc)
        if "allowRegister" in body:
            set_setting(conn, "tf_auth_allow_register", "1" if body["allowRegister"] else "0")
        if "redirectUri" in body:
            r = str(body.get("redirectUri") or "").strip()[:500]
            if r and not re.match(r"^https?://", r):
                raise ApiError(400, "回调地址需要以 http:// 或 https:// 开头")
            set_setting(conn, "tf_auth_redirect_uri", r)
        return _tf_auth_out(conn, request)


@router.post("/api/admin/auth/test")
async def admin_test_auth(request: Request):
    require_admin(request)
    try:
        body = await request.json()
    except Exception:
        body = {}
    with get_db() as conn:
        base = str(body.get("baseUrl") or get_setting(conn, "tf_auth_base_url", "") or "").strip().rstrip("/")
    if not base:
        return {"ok": False, "message": "未填写 TouchFish Auth 地址"}
    try:
        import httpx

        r = httpx.get(base + "/.well-known/openid-configuration", timeout=8.0)
        if r.status_code != 200:
            return {"ok": False, "message": f"HTTP {r.status_code}"}
        d = r.json()
        return {
            "ok": True,
            "message": "连接成功",
            "issuer": d.get("issuer"),
            "authorizationEndpoint": d.get("authorization_endpoint"),
            "tokenEndpoint": d.get("token_endpoint"),
            "userinfoEndpoint": d.get("userinfo_endpoint"),
            "scopes": d.get("scopes_supported"),
        }
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "message": f"连接失败：{type(e).__name__}: {e}"}


# ---- captcha settings（验证码） ----

def _captcha_out(conn) -> dict:
    from .captcha import captcha_config

    cfg = captcha_config(conn)
    secret = cfg["secret_key"]
    provider = cfg["provider"] if cfg["provider"] in ("off", "turnstile", "hcaptcha", "image") else "off"
    return {
        "provider": provider,
        "siteKey": cfg["site_key"],
        "hasSecret": bool(secret),
        "secretHint": ("••••" + secret[-4:]) if len(secret) >= 8 else ("••••" if secret else ""),
        "onLogin": cfg["on_login"],
        "onRegister": cfg["on_register"],
    }


@router.get("/api/admin/captcha")
async def admin_captcha_settings(request: Request):
    require_admin(request)
    with get_db() as conn:
        return _captcha_out(conn)


@router.put("/api/admin/captcha")
async def admin_save_captcha_settings(request: Request):
    require_admin(request)
    body = await request.json()
    with get_db() as conn:
        provider = str(body.get("provider") or get_setting(conn, "captcha_provider", "off")).strip().lower()
        if provider not in ("off", "turnstile", "hcaptcha", "image"):
            raise ApiError(400, "验证码类型不合法")
        set_setting(conn, "captcha_provider", provider)
        if "siteKey" in body:
            set_setting(conn, "captcha_site_key", str(body.get("siteKey") or "").strip()[:200])
        if body.get("clearSecret"):
            set_setting(conn, "captcha_secret_key", "")
        if "secretKey" in body:
            sk = str(body.get("secretKey") or "").strip()
            if sk:
                set_setting(conn, "captcha_secret_key", sk[:300])
        if "onLogin" in body:
            set_setting(conn, "captcha_on_login", "1" if body["onLogin"] else "0")
        if "onRegister" in body:
            set_setting(conn, "captcha_on_register", "1" if body["onRegister"] else "0")
        out = _captcha_out(conn)
        if (out["onLogin"] or out["onRegister"]) and provider in ("turnstile", "hcaptcha"):
            if not out["siteKey"] or not out["hasSecret"]:
                raise ApiError(400, "开启外部验证码前请先填写 Site Key 与 Secret Key")
        return out


# ---- email / SMTP settings（邮件与邮箱验证） ----

def _email_out(conn) -> dict:
    from ..services.mailer import email_config

    cfg = email_config(conn)
    pw = cfg["password"]
    return {
        "smtpHost": cfg["host"],
        "smtpPort": str(cfg["port"]),
        "smtpUsername": cfg["username"],
        "hasPassword": bool(pw),
        "passwordHint": ("••••" + pw[-4:]) if len(pw) >= 8 else ("••••" if pw else ""),
        "smtpFrom": cfg["from"],
        "smtpTls": cfg["tls"] if cfg["tls"] in ("starttls", "ssl", "none") else "starttls",
        "emailRequired": get_setting(conn, "email_required", "0") == "1",
        "emailVerifyRequired": get_setting(conn, "email_verify_required", "0") == "1",
        "emailDevMode": cfg["dev_mode"],
    }


@router.get("/api/admin/email")
async def admin_email_settings(request: Request):
    require_admin(request)
    with get_db() as conn:
        return _email_out(conn)


@router.put("/api/admin/email")
async def admin_save_email_settings(request: Request):
    require_admin(request)
    body = await request.json()
    with get_db() as conn:
        if "smtpHost" in body:
            set_setting(conn, "smtp_host", str(body.get("smtpHost") or "").strip()[:200])
        if "smtpPort" in body:
            try:
                port = int(body.get("smtpPort") or 587)
            except (TypeError, ValueError):
                raise ApiError(400, "端口格式不正确")
            if port < 1 or port > 65535:
                raise ApiError(400, "端口超出范围")
            set_setting(conn, "smtp_port", str(port))
        if "smtpUsername" in body:
            set_setting(conn, "smtp_username", str(body.get("smtpUsername") or "").strip()[:200])
        if body.get("clearPassword"):
            set_setting(conn, "smtp_password", "")
        if "smtpPassword" in body:
            pwd = str(body.get("smtpPassword") or "")
            if pwd:
                set_setting(conn, "smtp_password", pwd[:300])
        if "smtpFrom" in body:
            set_setting(conn, "smtp_from", str(body.get("smtpFrom") or "").strip()[:200])
        if "smtpTls" in body:
            tls = str(body.get("smtpTls") or "starttls").lower()
            if tls not in ("starttls", "ssl", "none"):
                raise ApiError(400, "加密方式不合法")
            set_setting(conn, "smtp_tls", tls)
        if "emailRequired" in body:
            set_setting(conn, "email_required", "1" if body["emailRequired"] else "0")
        if "emailVerifyRequired" in body:
            set_setting(conn, "email_verify_required", "1" if body["emailVerifyRequired"] else "0")
        if "emailDevMode" in body:
            set_setting(conn, "email_dev_mode", "1" if body["emailDevMode"] else "0")
        return _email_out(conn)


@router.post("/api/admin/email/test")
async def admin_test_email(request: Request):
    require_admin(request)
    body = await request.json()
    to = str(body.get("to") or "").strip()
    if not to or not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", to):
        raise ApiError(400, "请输入正确的收件邮箱")
    from ..services import mailer

    ok, err = await asyncio.to_thread(mailer.send_mail, to, "TF AI 测试邮件", "这是一封来自 TF AI 的测试邮件。", "")
    return {"ok": ok, "message": "测试邮件已发送" if ok else (err or "发送失败")}


@router.get("/api/admin/email/outbox")
async def admin_email_outbox(request: Request):
    require_admin(request)
    from ..services.mailer import get_outbox

    return {"emails": get_outbox(30)}


# ---- skills（私密技能配置） ----

@router.get("/api/admin/skills")
async def admin_skills(request: Request):
    require_admin(request)
    from ..tools.skills_tools import SKILL_LABELS, SKILL_NAMES, private_skill_names

    priv = private_skill_names()
    return {"skills": [{"name": n, "label": SKILL_LABELS.get(n, n), "private": n in priv} for n in SKILL_NAMES]}


@router.put("/api/admin/skills")
async def admin_save_skills(request: Request):
    require_admin(request)
    body = await request.json()
    from ..tools.skills_tools import SKILL_LABELS, SKILL_NAMES

    raw = body.get("private") or []
    priv = {str(x) for x in raw if str(x) in SKILL_NAMES}
    with get_db() as conn:
        set_setting(conn, "private_skills", json.dumps(sorted(priv), ensure_ascii=False))
    return {"skills": [{"name": n, "label": SKILL_LABELS.get(n, n), "private": n in priv} for n in SKILL_NAMES]}
