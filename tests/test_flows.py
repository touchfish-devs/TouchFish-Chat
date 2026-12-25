"""HTTP flow tests against the live backend: registration/invite, billing, 402, audit, branching, writing mode, uploads, notices, groups."""
import io
import json
import sys

import httpx

BASE = "http://127.0.0.1:8000"
FAIL = []


def check(name, cond, extra=""):
    if cond:
        print("  PASS", name)
    else:
        print("  FAIL", name, str(extra)[:400])
        FAIL.append(name)


def client():
    return httpx.Client(base_url=BASE, timeout=90)


def login(c, u, p):
    r = c.post("/auth/login", json={"username": u, "password": p})
    return r


def stream_send(c, chat_id, body):
    events = []
    with c.stream("POST", f"/api/chats/{chat_id}/messages", json=body) as r:
        if r.status_code != 200:
            return r.status_code, None, None
        raw = "".join(r.iter_text())
    for block in raw.split("\n\n"):
        data = ""
        for line in block.split("\n"):
            if line.startswith("data:"):
                data += line[5:].strip()
        if data:
            try:
                events.append(json.loads(data))
            except Exception:
                pass
    done = next((e for e in events if e.get("type") == "done"), None)
    text = "".join(e.get("delta", "") for e in events if e.get("type") == "text-delta")
    return 200, events, {"done": done, "text": text}


admin = client()
r = login(admin, "admin", "admin123456")
check("admin login", r.status_code == 200 and r.json()["role"] == "admin")

# --- invite + register ---
r = admin.post("/api/admin/invites", json={"maxUses": 3, "gift": 5_000_000, "note": "测试"})
check("create invite", r.status_code == 200 and r.json().get("code"), r.text)
code = r.json()["code"]

stu = client()
r = stu.post("/auth/register", json={"username": "xiaoming", "displayName": "小明", "password": "password123", "code": code})
check("register via invite", r.status_code == 200 and r.json()["balance"] == 5_000_000 and "plan" not in r.json(), r.text)
me = stu.get("/auth/me").json()
check("me after register", me["username"] == "xiaoming" and me["displayName"] == "小明")
r = stu.post("/auth/register", json={"username": "xiaoming", "password": "password123", "code": code})
check("duplicate register blocked", r.status_code == 409)

# --- chat flow + billing ---
chat = stu.post("/api/chats", json={"mode": "general"}).json()
code_, events, res = stream_send(stu, chat["id"], {"parts": [{"type": "text", "text": "帮我画一个函数图像"}]})
check("send & stream ok", code_ == 200 and res["done"], events[-1] if events else "")
tool_events = [e for e in events if e.get("type") == "tool-start"]
check("render_figure tool called", any(e["toolName"] == "render_figure" for e in tool_events), tool_events)
detail = stu.get(f"/api/chats/{chat['id']}").json()
check("chat has reply + title", len(detail["messages"]) == 2 and detail["chat"]["title"], detail["chat"])
usage = detail["usage"]
check("usage recorded", usage["input_tokens"] > 0 and usage["output_tokens"] > 0 and usage["calls"] >= 2, usage)
me2 = stu.get("/auth/me").json()
check("balance deducted", me2["balance"] < 5_000_000 and me2["balance"] == 5_000_000 - usage["charged_micro"], (me2["balance"], usage))
billing = stu.get("/api/billing").json()
check("billing days lists chat", any(c["chatId"] == chat["id"] for d in billing["days"] for c in d["chats"]), str(billing["days"])[:200])
cu = stu.get(f"/api/chats/{chat['id']}/usage").json()
msg0 = cu["messages"][0]
check("chat usage details", msg0["inputTokens"] > 0 and "cacheMissTokens" in msg0 and "cacheReadTokens" in msg0 and len(msg0["calls"]) >= 2, str(msg0)[:250])
check("usage has cache hit/miss", any(e["cacheReadTokens"] > 0 for e in cu["events"]), str(cu["events"])[:200])

# --- upload + attachment + export ---
from PIL import Image

buf = io.BytesIO()
Image.new("RGB", (64, 48), (255, 0, 0)).save(buf, "PNG")
r = stu.post("/api/upload", files={"file": ("red.png", buf.getvalue(), "image/png")}, data={"chatId": chat["id"]})
check("upload png", r.status_code == 200 and r.json()["path"].startswith("uploads/"), r.text)
up = r.json()
r = stu.post("/api/upload", files={"file": ("bad.exe", b"MZ", "application/octet-stream")})
check("upload rejects exe", r.status_code == 415)

code2, events2, res2 = stream_send(stu, chat["id"], {"parts": [{"type": "file", "path": up["path"], "url": up["url"], "filename": up["filename"], "mediaType": "image/png"}, {"type": "text", "text": "看看这张图"}]})
check("send with attachment", code2 == 200 and res2["done"] and len(res2["text"]) > 10, res2["text"][:80])

# upload md and export pdf
md_bytes = "# 导出测试\n\n行内公式 $x^2+1$。\n\n$$\n\\sum_{k=1}^n k = n(n+1)/2\n$$\n\n- 条目\n".encode("utf-8")
r = stu.post("/api/upload", files={"file": ("note.md", md_bytes, "text/markdown")})
md_path = r.json()["path"]
r = stu.post("/api/export", json={"path": md_path, "format": "pdf"})
check("api export pdf", r.status_code == 200 and r.json()["path"].endswith(".pdf"), r.text)
pdf_raw = stu.get("/api/files/raw", params={"path": r.json()["path"]})
check("pdf downloadable", pdf_raw.status_code == 200 and pdf_raw.content[:4] == b"%PDF", pdf_raw.content[:10])
r = stu.get("/api/files", params={"dir": "", "recursive": 1})
check("files listing", any(f["path"] == up["path"] for f in r.json()) and any(f["path"] == md_path for f in r.json()), str(r.json())[:200])
r = stu.delete("/api/files", params={"path": md_path})
check("delete file", r.status_code == 200)

# --- insufficient balance & 402 ---
me3 = stu.get("/auth/me").json()
r = admin.post("/api/admin/users/xiaoming/balance", json={"amount": -me3["balance"], "kind": "adjust", "note": "清零测试"})
check("admin zero balance", r.status_code == 200 and r.json()["balance"] == 0, r.text)
r = stu.post(f"/api/chats/{chat['id']}/messages", json={"parts": [{"type": "text", "text": "你好"}]})
check("402 when balance empty", r.status_code == 402 and "balance" in r.text, r.text[:150])
r = admin.post("/api/admin/users/xiaoming/balance", json={"amount": 10_000_000, "kind": "topup", "note": "补充"})
check("admin add balance", r.status_code == 200 and r.json()["balance"] == 10_000_000)
code3, events3, res3 = stream_send(stu, chat["id"], {"parts": [{"type": "text", "text": "现在还能用吗"}]})
check("works after top-up", code3 == 200 and res3["done"], str(res3)[:100])

# --- branching edit ---
detail = stu.get(f"/api/chats/{chat['id']}").json()
first_user = next(m for m in detail["messages"] if m["role"] == "user")
code4, events4, res4 = stream_send(stu, chat["id"], {"parts": [{"type": "text", "text": "改写后的问题：验证一下裂项求和"}], "editOf": first_user["id"]})
check("edit resend ok", code4 == 200 and res4["done"], str(res4)[:100])
detail2 = stu.get(f"/api/chats/{chat['id']}").json()
users = [m for m in detail2["messages"] if m["role"] == "user"]
check("branch path replaced", len(users) == 1 and users[0]["id"] != first_user["id"] and users[0]["parts"][0]["text"].startswith("改写后的问题"), users)
new_id = users[0]["id"]
vers = detail2["branches"].get(new_id)
check("version siblings listed", vers and first_user["id"] in vers and new_id in vers and len(vers) == 2, vers)
sw = stu.post(f"/api/chats/{chat['id']}/switch", json={"messageId": first_user["id"]}).json()
check("switch back shows old exchange", any(m["role"] == "assistant" for m in sw["messages"]) and sw["messages"][0]["id"] == first_user["id"], [m["id"] for m in sw["messages"]][:4])
sw2 = stu.post(f"/api/chats/{chat['id']}/switch", json={"messageId": new_id}).json()
check("switch forward works", sw2["messages"][0]["id"] == new_id)

# --- groups ---
r = stu.post("/api/groups", json={"title": "数学复习", "chatIds": [chat["id"]]})
check("create group", r.status_code == 200 and r.json()["id"], r.text)
gid = r.json()["id"]
lst = stu.get("/api/chats").json()
check("chat grouped", any(c["groupId"] == gid for c in lst["chats"] if c["id"] == chat["id"]), str(lst["groups"]))
r = stu.patch(f"/api/groups/{gid}", json={"title": "数学专题"})
check("rename group", r.json()["title"] == "数学专题")
r = stu.delete(f"/api/groups/{gid}")
check("dissolve group", r.status_code == 200)
lst = stu.get("/api/chats").json()
check("chat ungrouped", next(c for c in lst["chats"] if c["id"] == chat["id"])["groupId"] is None)

# --- search ---
r = stu.get("/api/chats/search", params={"q": "裂项"})
check("chat search hits", r.status_code == 200 and any(h["id"] == chat["id"] for h in r.json()["hits"]), r.text[:200])

# --- audit ---
r = admin.get("/api/admin/audit/users")
xrow = next((u for u in r.json()["users"] if u["username"] == "xiaoming"), None)
check("audit users", xrow and xrow["chatCount"] >= 1 and xrow["inputTokens"] > 0, str(xrow)[:200])
r = admin.get("/api/admin/audit/chats", params={"username": "xiaoming"})
check("audit chats", r.status_code == 200 and len(r.json()["chats"]) >= 1, r.text[:150])
ac = next(c for c in r.json()["chats"] if c["id"] == chat["id"])
r = admin.get(f"/api/admin/audit/chats/{chat['id']}")
adet = r.json()
check("audit detail", r.status_code == 200 and adet["owner"] == "xiaoming" and len(adet["messages"]) >= 2 and adet["totals"]["inputTokens"] > 0, str(adet.get("totals")))
check("audit usage by message", len(adet["usageByMessage"]) >= 1 and len(adet["events"]) >= 1)
r = admin.get(f"/api/admin/audit/chats/{chat['id']}", params={"username": "admin"})
check("audit detail wrong owner rejected", r.status_code == 404)
r = stu.get("/api/admin/audit/users")
check("student blocked from admin", r.status_code == 403)

# --- notices ---
r = admin.post("/api/admin/notices", json={"title": "系统通知", "body": "明天维护", "username": "xiaoming"})
check("send notice", r.status_code == 200)
nl = stu.get("/api/notices").json()
check("student sees notice unread", nl["unread"] == 1 and nl["notices"][0]["title"] == "系统通知" and nl["notices"][0]["read"] is False, nl)
stu.post("/api/notices/read", json={"upTo": nl["notices"][0]["id"]})
nl2 = stu.get("/api/notices").json()
check("notice read", nl2["unread"] == 0 and nl2["notices"][0]["read"] is True, nl2)
admin.post(f"/api/admin/notices/{r.json()['id']}/retract")
check("notice retracted", len(stu.get("/api/notices").json()["notices"]) == 0)

# --- model config admin ---
r = admin.get("/api/admin/models")
check("admin models list", r.status_code == 200 and any(m["id"] == "demo" for m in r.json()["models"]), r.text[:150])
r = admin.post("/api/admin/providers", json={"name": "测试接口", "type": "openai", "baseUrl": "http://127.0.0.1:1/v1", "apiKey": "sk-secret-123456"})
check("create provider", r.status_code == 200 and r.json()["apiKeyHint"].endswith("3456") and "secret" not in json.dumps(r.json()), r.text)
pid = r.json()["id"]
r = admin.post("/api/admin/models", json={"id": "second", "label": "第二模型", "providerId": pid, "upstreamName": "gpt-x", "enabled": True, "supportsReasoning": True, "prices": {"input": "1", "output": "2", "cacheRead": "0.5", "cacheWrite5m": "1", "cacheWrite1h": "1"}})
check("create model", r.status_code == 200 and r.json()["label"] == "第二模型", r.text[:200])
um = stu.get("/api/models").json()
check("user sees enabled models", len(um["models"]) == 2 and any(m["label"] == "第二模型" for m in um["models"]), um["models"])
r = admin.post("/api/admin/models/second/test")
check("test unreachable provider fails gracefully", r.status_code == 200 and r.json().get("ok") is False, r.text[:150])
r = admin.patch("/api/admin/models/second", json={"enabled": False})
um = stu.get("/api/models").json()
check("disabled model hidden", len(um["models"]) == 1)
r = admin.delete(f"/api/admin/providers/{pid}")
check("provider delete blocked while models exist", r.status_code == 409)
admin.delete("/api/admin/models/second")
r = admin.delete(f"/api/admin/providers/{pid}")
check("provider deleted", r.status_code == 200)
r = admin.put("/api/admin/config", json={"markup": 2})
check("markup saved", r.status_code == 200)
b2 = stu.get("/api/billing").json()
check("billing reflects config", b2["balance"] == stu.get("/auth/me").json()["balance"], "balance changed after markup only")
pre = stu.get("/auth/me").json()["balance"]
pre_cost = stu.get(f"/api/chats/{chat['id']}/usage").json()["totals"]["cost_micro"]
code6, events6, res6 = stream_send(stu, chat["id"], {"parts": [{"type": "text", "text": "再验证一下裂项求和"}]})
post = stu.get("/auth/me").json()["balance"]
cu2 = stu.get(f"/api/chats/{chat['id']}/usage").json()
delta_cost = cu2["totals"]["cost_micro"] - pre_cost
delta_charged = pre - post
check("markup doubles charge", delta_cost > 0 and abs(delta_charged - delta_cost * 2) <= 2 and abs((cu2["totals"]["charged_micro"] - cu2["totals"]["cost_micro"]) - delta_cost) <= 2, (pre, post, delta_cost, delta_charged, cu2["totals"]))
admin.put("/api/admin/config", json={"markup": 1})

# --- per-provider markup (× global markup) ---
p3r = admin.post("/api/admin/providers", json={"name": "倍率演示", "type": "mock", "markup": "3"})
check("create provider with markup", p3r.status_code == 200 and p3r.json()["markup"] == "3", p3r.text[:150])
pid3 = p3r.json()["id"]
check("invalid provider markup rejected", admin.post("/api/admin/providers", json={"name": "x", "type": "mock", "markup": "abc"}).status_code == 400)
r = admin.patch(f"/api/admin/providers/{pid3}", json={"markup": "4"})
check("patch provider markup", r.status_code == 200 and r.json()["markup"] == "4", r.text[:120])
check("patch invalid provider markup rejected", admin.patch(f"/api/admin/providers/{pid3}", json={"markup": "abc"}).status_code == 400)
admin.patch(f"/api/admin/providers/{pid3}", json={"markup": "3"})
plist = admin.get("/api/admin/providers").json()["providers"]
check("provider list exposes markup", any(p["id"] == pid3 and p["markup"] == "3" for p in plist), str(plist)[:200])
r = admin.post("/api/admin/models", json={"id": "demo_m3", "label": "倍率模型", "providerId": pid3, "upstreamName": "demo", "enabled": True, "supportsReasoning": False, "prices": {"input": "2", "output": "4", "cacheRead": "0.5", "cacheWrite5m": "1", "cacheWrite1h": "1"}})
check("create mock model for markup", r.status_code == 200, r.text[:150])
mc = stu.post("/api/chats", json={"mode": "general"}).json()
pre_b = stu.get("/auth/me").json()["balance"]
cm1, em1, rm1 = stream_send(stu, mc["id"], {"parts": [{"type": "text", "text": "你好呀"}], "model": "demo_m3"})
post_b = stu.get("/auth/me").json()["balance"]
cu_m = stu.get(f"/api/chats/{mc['id']}/usage").json()["totals"]
check(
    "provider markup multiplies charge",
    cm1 == 200 and rm1["done"] and cu_m["cost_micro"] > 0 and abs((pre_b - post_b) - cu_m["cost_micro"] * 3) <= 6,
    (pre_b, post_b, cu_m),
)
admin.put("/api/admin/config", json={"markup": 2})
pre_b2 = stu.get("/auth/me").json()["balance"]
cost0 = cu_m["cost_micro"]
cm2, em2, rm2 = stream_send(stu, mc["id"], {"parts": [{"type": "text", "text": "再说一遍"}], "model": "demo_m3"})
post_b2 = stu.get("/auth/me").json()["balance"]
cu_m2 = stu.get(f"/api/chats/{mc['id']}/usage").json()["totals"]
cost_delta = cu_m2["cost_micro"] - cost0
check(
    "global markup multiplies provider markup",
    cm2 == 200 and rm2["done"] and cost_delta > 0 and abs((pre_b2 - post_b2) - cost_delta * 6) <= 12,
    (pre_b2, post_b2, cost_delta, cu_m2),
)
admin.put("/api/admin/config", json={"markup": 1})
admin.delete("/api/admin/models/demo_m3")
admin.delete(f"/api/admin/providers/{pid3}")

# --- model display order ---
r1 = admin.post("/api/admin/models", json={"id": "ord_a", "label": "顺序甲", "providerId": "p_demo", "upstreamName": "demo", "enabled": True})
r2 = admin.post("/api/admin/models", json={"id": "ord_b", "label": "顺序乙", "providerId": "p_demo", "upstreamName": "demo", "enabled": True})
check("create order models", r1.status_code == 200 and r2.status_code == 200, (r1.text[:100], r2.text[:100]))
ids0 = [m["id"] for m in admin.get("/api/admin/models").json()["models"]]
check("models have default order", ids0[0] == "demo" and ids0.index("ord_a") < ids0.index("ord_b"), ids0)
check("reorder needs admin", stu.post("/api/admin/models/reorder", json={"ids": ["ord_b", "ord_a", "demo"]}).status_code == 403)
r = admin.post("/api/admin/models/reorder", json={"ids": ["ord_b", "ord_a", "demo"]})
check("reorder models", r.status_code == 200, r.text[:120])
ids1 = [m["id"] for m in admin.get("/api/admin/models").json()["models"]]
check("admin models follow new order", ids1 == ["ord_b", "ord_a", "demo"], ids1)
uids = [m["id"] for m in stu.get("/api/models").json()["models"]]
check("user model list follows order", uids == ["ord_b", "ord_a", "demo"], uids)
r = admin.post("/api/admin/models/reorder", json={"ids": ["bogus", "demo"]})
ids2 = [m["id"] for m in admin.get("/api/admin/models").json()["models"]]
check("reorder ignores unknown ids", r.status_code == 200 and ids2[0] == "demo" and set(ids2) == {"demo", "ord_a", "ord_b"}, ids2)
check("reorder needs ids", admin.post("/api/admin/models/reorder", json={"ids": []}).status_code == 400)
admin.delete("/api/admin/models/ord_a")
admin.delete("/api/admin/models/ord_b")
admin.post("/api/admin/models/reorder", json={"ids": ["demo"]})

# --- preset intent marker must not become the chat title ---
tc = stu.post("/api/chats", json={"mode": "general"}).json()
code_t, ev_t, res_t = stream_send(stu, tc["id"], {"parts": [{"type": "text", "text": "[[intent:解题]]"}, {"type": "text", "text": "请帮我分析这道二次函数题"}]})
td = stu.get(f"/api/chats/{tc['id']}").json()
check(
    "intent marker excluded from auto title",
    code_t == 200 and res_t["done"] and td["chat"]["title"] == "请帮我分析这道二次函数题" and "意图" not in td["chat"]["title"],
    td["chat"]["title"],
)

# --- deepseek search config + effort off + web toggle ---
sd = admin.get("/api/admin/models").json().get("search") or {}
check("admin search settings default", sd.get("deepseekApiKeySet") is False and sd.get("deepseekNativeTools") is True and sd.get("deepseekApiBase") == "https://api.deepseek.com", sd)
r = admin.put("/api/admin/config", json={"deepseekApiKey": "sk-ds-flow-1234", "deepseekApiBase": "https://api.deepseek.com", "deepseekNativeTools": False})
check("save deepseek search config", r.status_code == 200, r.text)
sd2 = admin.get("/api/admin/models").json().get("search") or {}
check(
    "deepseek key stored masked",
    sd2.get("deepseekApiKeySet") is True and sd2.get("deepseekApiKeyHint", "").endswith("1234")
    and "sk-ds-flow" not in json.dumps(sd2) and sd2.get("deepseekNativeTools") is False,
    sd2,
)
r = admin.put("/api/admin/config", json={"deepseekApiBase": "ftp://bad"})
check("deepseek base validated", r.status_code == 400, r.text[:100])
r = admin.put("/api/admin/config", json={"deepseekApiKeyClear": True, "deepseekNativeTools": True})
sd3 = admin.get("/api/admin/models").json().get("search") or {}
check("deepseek key cleared", sd3.get("deepseekApiKeySet") is False and sd3.get("deepseekNativeTools") is True, sd3)
r = stu.patch(f"/api/chats/{chat['id']}", json={"effort": "off"})
check("effort off accepted", r.status_code == 200 and r.json()["effort"] == "off", r.text[:200])
stu.patch(f"/api/chats/{chat['id']}", json={"effort": "low"})
code_ws, ev_ws, res_ws = stream_send(stu, chat["id"], {"parts": [{"type": "text", "text": "帮我搜索一下今天的新闻"}], "webSearch": False})
tr_ws = [e for e in (ev_ws or []) if e.get("type") == "tool-result" and e.get("toolName") == "web_search"]
check("webSearch off blocks web_search", code_ws == 200 and res_ws["done"] and tr_ws and tr_ws[0]["state"] == "output-error", str(tr_ws)[:200])

# --- wallet-only: zero balance blocked (402) + top-up + disable user ---
r = admin.post("/api/admin/users", json={"username": "free1", "displayName": "余额同学", "password": "password123", "role": "student"})
check("admin create zero-balance user", r.status_code == 200)
f = client()
r = login(f, "free1", "password123")
check("zero-balance user login", r.status_code == 200 and r.json()["balance"] == 0 and "plan" not in r.json(), r.text[:150])
fc = f.post("/api/chats", json={"mode": "general"}).json()
c7, e7, r7 = stream_send(f, fc["id"], {"parts": [{"type": "text", "text": "你好"}]})
check("zero balance blocked with 402", c7 == 402, str(c7))
r = admin.post("/api/admin/users/free1/balance", json={"amount": 2_000_000, "kind": "topup", "note": "测试"})
check("admin top-up balance", r.status_code == 200, r.text[:120])
c7b, e7b, r7b = stream_send(f, fc["id"], {"parts": [{"type": "text", "text": "你好"}]})
check("user with balance can chat", c7b == 200 and r7b["done"])
fu = f.get(f"/api/chats/{fc['id']}/usage").json()
me_f = f.get("/auth/me").json()
check("wallet deduction applied", fu["totals"]["charged_micro"] > 0 and me_f["balance"] == 2_000_000 - fu["totals"]["charged_micro"], (me_f, fu["totals"]))
r = admin.patch("/api/admin/users/free1", json={"disabled": True, "disabledReason": "测试停用"})
check("disable user", r.status_code == 200)
r = login(f, "free1", "password123")
check("disabled login 403", r.status_code == 403 and "测试停用" in r.text, r.text[:120])
r = admin.patch("/api/admin/users/free1", json={"disabled": False})
check("re-enable user", r.status_code == 200 and login(f, "free1", "password123").status_code == 200)
r = admin.patch("/api/admin/users/free1", json={"password": "newpass456"})
check("reset password", r.status_code == 200 and login(f, "free1", "newpass456").status_code == 200)

# --- mock triggers marks tool ---
code8, events8, res8 = stream_send(stu, chat["id"], {"parts": [{"type": "text", "text": "再读一下笔记列表"}]})
m8 = stu.get(f"/api/chats/{chat['id']}").json()["messages"][-1]
tool_names = [p["toolName"] for p in m8["parts"] if p["type"] == "tool"]
check("mock triggers marks tool", "marks" in tool_names, tool_names)

# --- initial balance on registration ---
r = admin.put("/api/admin/config", json={"registerGift": 3_000_000})
check("set initial balance", r.status_code == 200)
nb = client()
r = nb.post("/auth/register", json={"username": "newbie", "displayName": "新同学", "password": "password123"})
check("open register gets initial balance", r.status_code == 200 and r.json()["balance"] == 3_000_000, r.text)
led = nb.get("/api/billing").json()["credits"]
check("initial balance ledger", any(c["kind"] == "gift" and c["amount"] == 3_000_000 and "初始余额" in c["note"] for c in led), led)
r = admin.post("/api/admin/invites", json={"maxUses": 2, "gift": 0})
code0 = r.json()["code"]
nb2 = client()
r = nb2.post("/auth/register", json={"username": "invitee", "displayName": "invited", "password": "password123", "code": code0})
check("invite gift 0 falls back to initial balance", r.status_code == 200 and r.json()["balance"] == 3_000_000, r.text)
r = admin.post("/api/admin/invites", json={"maxUses": 2, "gift": 8_000_000})
code8b = r.json()["code"]
nb3 = client()
r = nb3.post("/auth/register", json={"username": "invitee2", "password": "password123", "code": code8b})
check("invite gift overrides initial balance", r.status_code == 200 and r.json()["balance"] == 8_000_000, r.text)
admin.put("/api/admin/config", json={"registerGift": 0})

# --- redeem codes & custom invite codes ---
r = admin.post("/api/admin/invites", json={"code": "class2026", "maxUses": 1, "gift": 1_000_000})
check("custom invite code", r.status_code == 200 and r.json()["code"] == "CLASS2026", r.text[:150])
cc = r.json()["code"]
r2 = admin.post("/api/admin/invites", json={"code": "class2026", "maxUses": 1})
check("duplicate custom invite rejected", r2.status_code == 409, r2.text[:120])
r2 = admin.post("/api/admin/invites", json={"code": "x", "maxUses": 1})
check("invalid custom invite rejected", r2.status_code == 400, r2.text[:120])
rnd_inv = admin.post("/api/admin/invites", json={"maxUses": 1})
check("random invite still generated", rnd_inv.status_code == 200 and rnd_inv.json()["code"].startswith("XZ") and len(rnd_inv.json()["code"]) == 10, rnd_inv.text[:120])
c_cust = client()
r = c_cust.post("/auth/register", json={"username": "classmate1", "password": "password123", "code": cc})
check("register with custom invite code", r.status_code == 200 and r.json()["balance"] == 1_000_000, r.text[:150])

r = admin.post("/api/admin/redeem-codes", json={"amount": 0})
check("redeem code needs amount", r.status_code == 400, r.text[:120])
r = admin.post("/api/admin/redeem-codes", json={"code": "topup20", "amount": 2_000_000, "maxUses": 2, "note": "活动"})
check("create custom redeem code", r.status_code == 200 and r.json()["code"] == "TOPUP20" and r.json()["amount"] == 2_000_000, r.text[:150])
check("redeem code returned fields", r.json()["maxUses"] == 2 and r.json()["uses"] == 0, r.text[:150])
r = admin.post("/api/admin/redeem-codes", json={"code": "TOPUP20", "amount": 1_000_000})
check("duplicate redeem code rejected", r.status_code == 409, r.text[:120])
r = admin.post("/api/admin/redeem-codes", json={"amount": 3_000_000, "maxUses": 1})
check("random redeem code generated", r.status_code == 200 and len(r.json()["code"]) >= 8 and r.json()["code"].startswith("DH"), r.text[:120])
rnd_code = r.json()["code"]

r = nb.post("/api/redeem", json={"code": "topup20"})
check("redeem blocked while recharge closed", r.status_code == 403 and "未开放" in r.text, r.text[:120])
site_rc0 = client().get("/api/site").json()
check("site exposes recharge off by default", site_rc0.get("recharge", {}).get("enabled") is False and "充值" in site_rc0["recharge"].get("note", ""), str(site_rc0.get("recharge"))[:150])
check("recharge admin needs admin", stu.put("/api/admin/recharge", json={"enabled": True}).status_code == 403)
r = admin.put("/api/admin/recharge", json={"enabled": True, "note": "## 充值说明\n\n输入兑换码即可充值。"})
check("enable recharge page", r.status_code == 200 and r.json()["enabled"] is True and "输入兑换码" in r.json()["note"], r.text[:150])
site_rc1 = client().get("/api/site").json()
check("public site reflects recharge enabled", site_rc1["recharge"]["enabled"] is True and "输入兑换码" in site_rc1["recharge"]["note"], str(site_rc1.get("recharge"))[:150])
r = admin.get("/api/admin/recharge")
check("admin reads recharge settings", r.status_code == 200 and r.json()["enabled"] is True, r.text[:120])

bal_pre = nb.get("/auth/me").json()["balance"]
r = nb.post("/api/redeem", json={"code": "topup20"})
check("redeem adds balance", r.status_code == 200 and r.json()["amount"] == 2_000_000 and r.json()["balance"] == bal_pre + 2_000_000, r.text[:150])
check("redeem updates me balance", nb.get("/auth/me").json()["balance"] == bal_pre + 2_000_000)
led2 = nb.get("/api/billing").json()["credits"]
check("redeem ledger entry", any(c["kind"] == "redeem" and c["amount"] == 2_000_000 and "TOPUP20" in c["note"] for c in led2), led2[:3])
r = nb.post("/api/redeem", json={"code": "TOPUP20"})
check("same user cannot redeem twice", r.status_code == 400 and "已经兑换" in r.text, r.text[:120])
r = nb2.post("/api/redeem", json={"code": "TOPUP20"})
check("second user can redeem shared code", r.status_code == 200, r.text[:120])
r = nb3.post("/api/redeem", json={"code": "TOPUP20"})
check("redeem code use limit enforced", r.status_code == 400 and "用完" in r.text, r.text[:120])
r = nb.post("/api/redeem", json={"code": "NOSUCH"})
check("unknown redeem code rejected", r.status_code == 404, r.text[:120])
r = admin.delete("/api/admin/redeem-codes/" + rnd_code)
check("revoke redeem code", r.status_code == 200)
r = nb.post("/api/redeem", json={"code": rnd_code})
check("revoked redeem code rejected", r.status_code == 400 and "作废" in r.text, r.text[:120])
r = stu.post("/api/admin/redeem-codes", json={"amount": 1_000_000})
check("student cannot create redeem code", r.status_code == 403, str(r.status_code))

# --- chat sharing ---
r = stu.get(f"/api/chats/{chat['id']}/share")
check("no share initially", r.status_code == 200 and r.json()["share"] is None, r.text[:120])
r = stu.post(f"/api/chats/{chat['id']}/share", json={"allowFork": True})
check("create share", r.status_code == 200 and r.json()["id"].startswith("s_") and r.json()["allowFork"] is True, r.text[:200])
sid = r.json()["id"]
anon2 = client()
r = anon2.get(f"/api/shares/{sid}")
sd = r.json()
check("public share view without login", r.status_code == 200 and sd["title"] and len(sd["messages"]) >= 2 and sd["allowFork"] is True, r.text[:200])
check("public share omits internals", "files" not in sd and "chatId" not in sd, str(list(sd.keys())))
r2 = stu.post(f"/api/chats/{chat['id']}/share", json={"allowFork": True})
sid2 = r2.json()["id"]
check(
    "new share snapshot revokes old link",
    sid2 != sid and anon2.get(f"/api/shares/{sid}").status_code == 404 and anon2.get(f"/api/shares/{sid2}").status_code == 200,
    str(r2.status_code),
)
sid = sid2
r = stu.get(f"/api/chats/{chat['id']}/share")
check("owner sees active share", r.status_code == 200 and r.json()["share"]["id"] == sid, r.text[:150])
r = c_cust.patch(f"/api/shares/{sid}", json={"allowFork": False})
check("non-owner cannot patch share", r.status_code == 403, r.text[:120])
r = c_cust.delete(f"/api/shares/{sid}")
check("non-owner cannot revoke share", r.status_code == 403, r.text[:120])
r = stu.patch(f"/api/shares/{sid}", json={"allowFork": False})
check("toggle fork off", r.status_code == 200 and r.json()["allowFork"] is False, r.text[:150])
r = c_cust.post(f"/api/shares/{sid}/fork", json={})
check("fork blocked when disabled", r.status_code == 400 and "继续对话" in r.text, r.text[:120])
stu.patch(f"/api/shares/{sid}", json={"allowFork": True})
r = anon2.post(f"/api/shares/{sid}/fork", json={})
check("anonymous fork needs login", r.status_code == 401, str(r.status_code))
r = c_cust.post(f"/api/shares/{sid}/fork", json={})
check("fork creates chat", r.status_code == 200 and r.json().get("chatId"), r.text[:150])
new_chat_id = r.json()["chatId"]
d = c_cust.get(f"/api/chats/{new_chat_id}").json()
check("forked chat copies messages", len(d["messages"]) == len(sd["messages"]) and d["chat"]["title"] == sd["title"], str(d.get("chat")))
before_n = len(d["messages"])
code_f, ev_f, res_f = stream_send(c_cust, new_chat_id, {"parts": [{"type": "text", "text": "继续追问"}]})
after_f = c_cust.get(f"/api/chats/{new_chat_id}").json()["messages"]
check("forked chat can continue", code_f == 200 and res_f["done"] and len(after_f) == before_n + 2, str(res_f)[:100])
check("original chat unaffected by fork", stu.get(f"/api/chats/{chat['id']}").status_code == 200)
r = stu.delete(f"/api/shares/{sid}")
check("revoke share", r.status_code == 200)
check("revoked share not accessible", anon2.get(f"/api/shares/{sid}").status_code == 404)
check("fork revoked share rejected", c_cust.post(f"/api/shares/{sid}/fork", json={}).status_code == 404)
check("unknown share 404", anon2.get("/api/shares/s_doesnotexist").status_code == 404)

# --- share file access: only referenced files are exposed, fork copies them ---
up2 = stu.post("/api/upload", files={"file": ("share.png", buf.getvalue(), "image/png")}).json()
chat2 = stu.post("/api/chats", json={"mode": "general"}).json()
stream_send(stu, chat2["id"], {"parts": [{"type": "file", "path": up2["path"], "url": up2["url"], "filename": up2["filename"], "mediaType": "image/png"}, {"type": "text", "text": "看这张图"}], "webSearch": False})
sh2 = stu.post(f"/api/chats/{chat2['id']}/share", json={"allowFork": True}).json()
r = anon2.get("/api/files/raw", params={"path": up2["path"], "share": sh2["id"]})
check("shared image accessible anonymously via share", r.status_code == 200 and r.content[:4] == b"\x89PNG", str(r.status_code))
r = anon2.get("/api/files/raw", params={"path": "uploads/not-in-share.png", "share": sh2["id"]})
check("unrelated file not exposed via share", r.status_code == 403, str(r.status_code))
r = anon2.get("/api/files/raw", params={"path": up2["path"]})
check("file raw still requires login without share", r.status_code == 401, str(r.status_code))
r = anon2.get("/api/files/raw", params={"path": up2["path"], "share": "s_bad"})
check("bad share id rejected on file", r.status_code == 404, str(r.status_code))
r = c_cust.post(f"/api/shares/{sh2['id']}/fork", json={})
chat3 = r.json().get("chatId")
r = c_cust.get("/api/files/raw", params={"path": up2["path"]})
check("fork copies referenced files into forkee workspace", bool(chat3) and r.status_code == 200 and r.content[:4] == b"\x89PNG", str(r.status_code))

# --- share expiry: 1/7/30 days or permanent; expired links stop working everywhere ---
import time as _time
now_ms = int(_time.time() * 1000)
r = stu.post(f"/api/chats/{chat2['id']}/share", json={"allowFork": True, "days": 1})
sh3 = r.json()
check("share with 1 day expiry", r.status_code == 200 and isinstance(sh3.get("expiresAt"), int) and now_ms + 80000000 < sh3["expiresAt"] < now_ms + 90000000, r.text[:200])
r = anon2.get(f"/api/shares/{sh3['id']}")
check("unexpired share readable", r.status_code == 200 and r.json().get("expiresAt") == sh3.get("expiresAt"), r.text[:150])
r = stu.patch(f"/api/shares/{sh3['id']}", json={"days": 0})
check("patch share to permanent", r.status_code == 200 and r.json().get("expiresAt") is None, r.text[:200])
r = stu.post(f"/api/chats/{chat2['id']}/share", json={"allowFork": True, "days": 5})
check("invalid expiry days rejected", r.status_code == 400, str(r.status_code))
sh4 = stu.post(f"/api/chats/{chat2['id']}/share", json={"allowFork": True, "days": 7}).json()
check("share with 7 day expiry", sh4.get("expiresAt", 0) > now_ms + 6 * 86400000, str(sh4)[:150])
import sqlite3 as _sqlite3
_con = _sqlite3.connect("D:/TFAI/backend/data/app.db")
_con.execute("UPDATE chat_shares SET expires_at=? WHERE id=?", (now_ms - 1000, sh4["id"]))
_con.commit()
_con.close()
r = anon2.get(f"/api/shares/{sh4['id']}")
check("expired share rejected", r.status_code == 404 and "过期" in r.text, r.text[:120])
r = c_cust.post(f"/api/shares/{sh4['id']}/fork", json={})
check("fork expired share rejected", r.status_code == 404, str(r.status_code))
r = anon2.get("/api/files/raw", params={"path": up2["path"], "share": sh4["id"]})
check("expired share blocks files", r.status_code == 404 and "过期" in r.text, r.text[:120])
r = stu.get(f"/api/chats/{chat2['id']}/share")
check("expired share not listed as active", r.status_code == 200 and r.json()["share"] is None, r.text[:150])

# --- anonymous share downloads: 10 MB per IP per day; logged-in viewers unlimited ---
big = b"x" * (6 * 1024 * 1024)
up_big = stu.post("/api/upload", files={"file": ("big.txt", big, "text/plain")}).json()
chat_big = stu.post("/api/chats", json={"mode": "general"}).json()
stream_send(stu, chat_big["id"], {"parts": [{"type": "file", "path": up_big["path"], "url": up_big["url"], "filename": up_big["filename"], "mediaType": "text/plain"}, {"type": "text", "text": "看这个文件"}], "webSearch": False})
sh_big = stu.post(f"/api/chats/{chat_big['id']}/share", json={"allowFork": True}).json()
fresh_anon = client()
r = fresh_anon.get("/api/files/raw", params={"path": up_big["path"], "share": sh_big["id"]})
check("anonymous big share download allowed under limit", r.status_code == 200 and len(r.content) == len(big), str(r.status_code))
r = fresh_anon.get("/api/files/raw", params={"path": up_big["path"], "share": sh_big["id"]})
check("anonymous download over IP daily limit blocked", r.status_code == 429 and "10 MB" in r.text, r.text[:120])
r = c_cust.get("/api/files/raw", params={"path": up_big["path"], "share": sh_big["id"]})
check("logged-in share download not limited", r.status_code == 200 and len(r.content) == len(big), str(r.status_code))

# --- site & manual ---
anon = client()
r = anon.get("/api/site")
site0 = r.json()
check("public site defaults", r.status_code == 200 and site0["brandName"] == "TF AI" and len(site0["manual"]["tabs"]) >= 4 and "TF AI" in json.dumps(site0["manual"], ensure_ascii=False), str(site0)[:150])
new_manual = {"tabs": [
    {"title": "介绍", "blocks": [
        {"type": "para", "text": "## 欢迎使用测试站"},
        {"type": "para", "text": "这是段落"},
        {"type": "card", "title": "卡片一", "text": "卡片内容"},
        {"type": "cards", "items": [{"title": "甲", "text": "内容甲"}, {"title": "乙", "text": "内容乙"}]},
    ]},
    {"title": "进阶", "blocks": [{"type": "para", "text": "第二页"}]},
]}
r = admin.put("/api/admin/site", json={"brandName": "测试小站", "manual": new_manual})
check("admin save site", r.status_code == 200 and r.json()["brandName"] == "测试小站" and len(r.json()["manual"]["tabs"]) == 2, r.text[:200])
check("public site terms empty by default", (site0.get("terms") or "") == "", str(site0.get("terms"))[:80])
r = admin.put("/api/admin/site", json={"terms": "# 用户协议\n\n请遵守规则。"})
check("admin save terms", r.status_code == 200 and "# 用户协议" in r.json()["terms"], r.text[:150])
check("public site exposes terms", anon.get("/api/site").json()["terms"].startswith("# 用户协议"))
r = admin.put("/api/admin/site", json={"terms": "x" * 20001})
check("terms too long rejected", r.status_code == 400, str(r.status_code))
r = anon.get("/api/site")
check("public site updated", r.json()["brandName"] == "测试小站" and r.json()["manual"]["tabs"][0]["blocks"][2]["title"] == "卡片一", str(r.json())[:200])
r = admin.put("/api/admin/site", json={"manual": {"tabs": []}})
check("empty manual rejected", r.status_code == 400)
r = admin.put("/api/admin/site", json={"brandName": ""})
check("empty brand rejected", r.status_code == 400)
r = stu.put("/api/admin/site", json={"brandName": "x"})
check("student cannot edit site", r.status_code == 403)
# icon upload
from PIL import Image as _Img
import io as _io
_ib = _io.BytesIO()
_Img.new("RGB", (32, 32), (20, 120, 220)).save(_ib, "PNG")
r = admin.post("/api/admin/site/icon", files={"file": ("logo.png", _ib.getvalue(), "image/png")})
check("upload site icon", r.status_code == 200 and r.json()["url"].startswith("/site/icon"), r.text)
icon_url = r.json()["url"]
r = anon.get(icon_url)
check("public site icon served", r.status_code == 200 and r.content[:4] == b"\x89PNG", str(r.status_code))
check("site icon url saved", anon.get("/api/site").json()["brandIconUrl"].startswith("/site/icon"))
r = admin.post("/api/admin/site/icon", files={"file": ("bad.exe", b"MZ", "application/octet-stream")})
check("site icon rejects bad type", r.status_code == 400)

# --- promote / demote admins ---
r = admin.patch("/api/admin/users/xiaoming", json={"role": "admin"})
check("promote user to admin", r.status_code == 200)
check("promoted user can access admin", stu.get("/api/admin/users").status_code == 200)
r = stu.patch("/api/admin/users/xiaoming", json={"role": "student"})
check("cannot demote self", r.status_code == 400 and "自己" in r.text, r.text[:120])
r = admin.patch("/api/admin/users/admin", json={"role": "student"})
check("cannot demote self admin", r.status_code == 400)
r = admin.patch("/api/admin/users/xiaoming", json={"role": "student"})
check("demote back", r.status_code == 200 and stu.get("/api/admin/users").status_code == 403)

# --- CLI promote_admin ---
import subprocess, os as _os
_env = dict(_os.environ)
_env["PYTHONIOENCODING"] = "utf-8"
r = subprocess.run([sys.executable, "promote_admin.py", "free1"], cwd="D:/TFAI/backend", capture_output=True, text=True, encoding="utf-8", env=_env)
check("cli promote_admin", "已把 free1 设为管理员" in r.stdout, r.stdout + r.stderr)
check("cli promoted role", f.get("/auth/me").json()["role"] == "admin")
r = subprocess.run([sys.executable, "promote_admin.py", "free1", "--revoke"], cwd="D:/TFAI/backend", capture_output=True, text=True, encoding="utf-8", env=_env)
check("cli revoke_admin", "已取消 free1 的管理员身份" in r.stdout and f.get("/auth/me").json()["role"] == "student", r.stdout + r.stderr)
r = subprocess.run([sys.executable, "promote_admin.py", "nobody"], cwd="D:/TFAI/backend", capture_output=True, text=True, encoding="utf-8", env=_env)
check("cli missing user", "找不到账号" in r.stdout and r.returncode == 1, r.stdout)

# --- captcha (image + external config) ---
import sqlite3 as _sqlite3


def _db():
    con = _sqlite3.connect("D:/TFAI/backend/data/app.db")
    con.row_factory = _sqlite3.Row
    return con


opts0 = anon.get("/auth/options").json()
check(
    "options expose captcha/email defaults",
    opts0["captcha"]["provider"] == "off" and opts0["captcha"]["login"] is False and opts0["email"]["required"] is False and opts0["email"]["verifyRequired"] is False,
    opts0,
)
r = admin.put("/api/admin/captcha", json={"provider": "turnstile", "onLogin": True, "onRegister": False})
check("turnstile without keys rejected", r.status_code == 400 and "Site Key" in r.text, r.text[:150])
check("admin captcha needs admin", stu.put("/api/admin/captcha", json={"provider": "image"}).status_code == 403)
r = admin.put("/api/admin/captcha", json={"provider": "image", "onLogin": True, "onRegister": True})
check("save image captcha config", r.status_code == 200 and r.json()["provider"] == "image" and r.json()["onLogin"] is True and r.json()["onRegister"] is True, r.text[:200])
opts1 = anon.get("/auth/options").json()
check(
    "options reflect captcha on",
    opts1["captcha"]["provider"] == "image" and opts1["captcha"]["login"] is True and opts1["captcha"]["register"] is True and opts1["captcha"]["siteKey"] == "",
    opts1["captcha"],
)
r = anon.get("/auth/captcha")
check("image captcha endpoint", r.status_code == 200 and r.json()["id"].startswith("cap_") and r.json()["image"].startswith("data:image/png;base64,"), r.text[:120])
cap_id = r.json()["id"]
with _db() as con:
    cap_code = con.execute("SELECT code FROM captchas WHERE id=?", (cap_id,)).fetchone()["code"]
cap_client = client()
r = cap_client.post("/auth/register", json={"username": "capuser", "password": "password123"})
check("register requires captcha code", r.status_code == 400 and r.json().get("code") == "captcha_required", r.text[:150])
r = cap_client.post("/auth/register", json={"username": "capuser", "password": "password123", "captchaId": cap_id, "captchaCode": "ZZZZ"})
check("wrong captcha rejected", r.status_code == 400 and r.json().get("code") == "captcha_wrong", r.text[:150])
r = cap_client.post("/auth/register", json={"username": "capuser", "password": "password123", "captchaId": cap_id, "captchaCode": cap_code})
check("captcha is single-use", r.status_code == 400 and r.json().get("code") == "captcha_expired", r.text[:150])
cap2 = anon.get("/auth/captcha").json()
cap_id2 = cap2["id"]
with _db() as con:
    cap_code2 = con.execute("SELECT code FROM captchas WHERE id=?", (cap_id2,)).fetchone()["code"]
r = cap_client.post("/auth/register", json={"username": "capuser", "password": "password123", "captchaId": cap_id2, "captchaCode": cap_code2.lower()})
check("register with valid captcha", r.status_code == 200 and r.json()["username"] == "capuser", r.text[:150])
cap3 = anon.get("/auth/captcha").json()
with _db() as con:
    cap_code3 = con.execute("SELECT code FROM captchas WHERE id=?", (cap3["id"],)).fetchone()["code"]
r = anon.post("/auth/login", json={"username": "capuser", "password": "password123"})
check("login requires captcha", r.status_code == 400 and r.json().get("code") == "captcha_required", r.text[:150])
r = anon.post("/auth/login", json={"username": "capuser", "password": "password123", "captchaId": cap3["id"], "captchaCode": cap_code3})
check("login with valid captcha", r.status_code == 200 and r.json()["username"] == "capuser", r.text[:150])
r = admin.put("/api/admin/captcha", json={"provider": "hcaptcha", "siteKey": "site-123", "secretKey": "secret-abcdef", "onLogin": False, "onRegister": True})
hc = r.json()
check("external captcha config masked", r.status_code == 200 and hc["provider"] == "hcaptcha" and hc["hasSecret"] is True and "secret-abcdef" not in r.text and hc["onRegister"] is True, r.text[:200])
opt_ext = anon.get("/auth/options").json()["captcha"]
check("options expose external site key", opt_ext["provider"] == "hcaptcha" and opt_ext["siteKey"] == "site-123" and opt_ext["register"] is True and opt_ext["login"] is False, opt_ext)
r = client().post("/auth/register", json={"username": "extuser", "password": "password123"})
check("external captcha requires token", r.status_code == 400 and r.json().get("code") == "captcha_required", r.text[:150])
r = admin.put("/api/admin/captcha", json={"provider": "off", "onLogin": False, "onRegister": False, "clearSecret": True})
check("disable captcha", r.status_code == 200 and r.json()["provider"] == "off" and r.json()["hasSecret"] is False, r.text[:150])
opts2 = anon.get("/auth/options").json()
check("options captcha off", opts2["captcha"]["provider"] == "off" and opts2["captcha"]["login"] is False and opts2["captcha"]["register"] is False, opts2["captcha"])
check("captcha endpoint 400 when off", anon.get("/auth/captcha").status_code == 400)

# --- email + email verification (dev outbox) ---
r = admin.put("/api/admin/email", json={"emailRequired": True, "emailVerifyRequired": True, "emailDevMode": True, "smtpHost": "smtp.example.com", "smtpPort": "465", "smtpUsername": "mailer@example.com", "smtpPassword": "smtp-secret-pass", "smtpFrom": "TF AI <mailer@example.com>", "smtpTls": "ssl"})
em = r.json()
check(
    "save email settings",
    r.status_code == 200 and em["emailRequired"] and em["emailVerifyRequired"] and em["emailDevMode"] and em["hasPassword"]
    and "smtp-secret-pass" not in r.text and em["smtpHost"] == "smtp.example.com" and em["smtpTls"] == "ssl",
    r.text[:300],
)
check("bad smtp port rejected", admin.put("/api/admin/email", json={"smtpPort": "abc"}).status_code == 400)
opts_e = anon.get("/auth/options").json()["email"]
check("options expose email requirements", opts_e["required"] is True and opts_e["verifyRequired"] is True, opts_e)
check("test email validates address", admin.post("/api/admin/email/test", json={"to": "bad"}).status_code == 400)
r = admin.post("/api/admin/email/test", json={"to": "admin@example.com"})
check("test email ok in dev mode", r.status_code == 200 and r.json()["ok"] is True, r.text[:150])
outbox0 = admin.get("/api/admin/email/outbox").json()["emails"]
check("outbox has test mail", any(e["to"] == "admin@example.com" for e in outbox0), str(outbox0)[:200])
check("student cannot read email settings", stu.get("/api/admin/email").status_code == 403)
check("student cannot read outbox", stu.get("/api/admin/email/outbox").status_code == 403)
mu = client()
r = mu.post("/auth/register", json={"username": "mailuser", "password": "password123"})
check("register requires email when verify required", r.status_code == 400 and "邮箱" in r.text, r.text[:150])
r = mu.post("/auth/register", json={"username": "mailuser", "password": "password123", "email": "not-an-email"})
check("register rejects bad email", r.status_code == 400 and "邮箱格式" in r.text, r.text[:150])
r = mu.post("/auth/register", json={"username": "mailuser", "password": "password123", "email": "MailUser@Example.com"})
rj = r.json()
check("register needs verification", r.status_code == 200 and rj.get("needsVerification") is True and rj.get("username") == "mailuser" and rj.get("email") == "m***@example.com", r.text[:200])
check("no session before email verified", mu.get("/auth/me").status_code == 401)
outbox1 = admin.get("/api/admin/email/outbox").json()["emails"]
latest = next((e for e in outbox1 if e["to"] == "mailuser@example.com"), None)
check("verification email in outbox", latest is not None and len(latest["code"]) == 6 and latest["code"] in latest["body"] and "邮箱验证码" in latest["subject"], str(latest)[:200])
code_mail = latest["code"] if latest else "000000"
r = client().post("/auth/register", json={"username": "mailuser2", "password": "password123", "email": "mailuser@example.com"})
check("duplicate email rejected", r.status_code == 409 and "邮箱" in r.text, r.text[:150])
r = login(mu, "mailuser", "password123")
check(
    "login before verify blocked with email_unverified",
    r.status_code == 403 and r.json().get("code") == "email_unverified" and r.json().get("username") == "mailuser" and r.json().get("email") == "m***@example.com",
    r.text[:200],
)
check("verify-email requires 6 digits", mu.post("/auth/verify-email", json={"username": "mailuser", "code": "abc"}).status_code == 400)
wrong_mail = "000001" if code_mail != "000001" else "000002"
r = mu.post("/auth/verify-email", json={"username": "mailuser", "code": wrong_mail})
check("wrong email code rejected", r.status_code == 400 and "不正确" in r.text, r.text[:150])
r = mu.post("/auth/verify-email", json={"username": "mailuser", "code": code_mail})
check("verify email logs in", r.status_code == 200 and r.json()["username"] == "mailuser" and r.json().get("emailVerified") is True and r.json().get("email") == "mailuser@example.com", r.text[:200])
check("session after verify", mu.get("/auth/me").json().get("username") == "mailuser")
check("verified login without captcha", login(client(), "mailuser", "password123").status_code == 200)
mu3 = client()
r = mu3.post("/auth/register", json={"username": "mailuser3", "password": "password123", "email": "three@example.com"})
check("third user needs verification", r.status_code == 200 and r.json().get("needsVerification") is True, r.text[:150])
r = mu3.post("/auth/resend-verification", json={"username": "mailuser3"})
check("resend cooldown enforced", r.status_code == 429, r.text[:120])
with _db() as con:
    con.execute("UPDATE email_codes SET created_at = created_at - 61000 WHERE username='mailuser3'")
    con.commit()
r = mu3.post("/auth/resend-verification", json={"username": "mailuser3"})
check("resend after cooldown ok", r.status_code == 200 and r.json().get("ok") is True and r.json().get("email") == "t***@example.com", r.text[:150])
outbox2 = admin.get("/api/admin/email/outbox").json()["emails"]
latest3 = next((e for e in outbox2 if e["to"] == "three@example.com"), None)
r = mu3.post("/auth/verify-email", json={"username": "mailuser3", "code": latest3["code"] if latest3 else "000000"})
check("resend code verifies", r.status_code == 200 and r.json().get("emailVerified") is True, r.text[:150])
r = mu3.post("/auth/resend-verification", json={"username": "mailuser3"})
check("resend for verified user reports verified", r.status_code == 200 and r.json().get("emailVerified") is True, r.text[:120])
r = admin.put("/api/admin/email", json={"emailRequired": False, "emailVerifyRequired": False, "emailDevMode": False, "smtpHost": "", "smtpUsername": "", "clearPassword": True, "smtpFrom": "", "smtpTls": "starttls", "smtpPort": "587"})
check("reset email settings", r.status_code == 200 and r.json()["emailVerifyRequired"] is False and r.json()["hasPassword"] is False, r.text[:150])
carol = client()
r = carol.post("/auth/register", json={"username": "localcarol", "password": "password123", "email": "carol@example.com"})
check("register with email without verification requirement", r.status_code == 200 and r.json().get("email") == "carol@example.com" and r.json().get("emailVerified") is False, r.text[:200])

# --- private skills admin ---
r = admin.get("/api/admin/skills")
sk = r.json()["skills"] if r.status_code == 200 else []
check("admin skills list", r.status_code == 200 and len(sk) >= 8 and all(s["private"] is False for s in sk), str(sk)[:200])
check("student cannot read skills admin", stu.get("/api/admin/skills").status_code == 403)
check("student cannot save skills admin", stu.put("/api/admin/skills", json={"private": ["visualize"]}).status_code == 403)
r = admin.put("/api/admin/skills", json={"private": ["visualize", "oi-talk", "bogus"]})
skj = r.json()["skills"]
check("save private skills", r.status_code == 200 and sorted(s["name"] for s in skj if s["private"]) == ["oi-talk", "visualize"], str(skj)[:300])
r = admin.get("/api/admin/skills")
check("private skills persisted", any(s["name"] == "visualize" and s["private"] for s in r.json()["skills"]))
with _db() as con:
    pv = con.execute("SELECT value FROM settings WHERE key='private_skills'").fetchone()["value"]
check("private skills setting stored", "visualize" in pv and "bogus" not in pv, pv)
r = admin.put("/api/admin/skills", json={"private": []})
check("clear private skills", r.status_code == 200 and all(s["private"] is False for s in r.json()["skills"]))

# --- TouchFish Auth (OIDC) integration with a local mock provider ---
import base64 as _b64
import hashlib as _hashlib
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse

_tf_state = {
    "forms": [],
    "users": {
        "code-alice": {"sub": "sub_alice_1", "preferred_username": "tf_alice", "name": "Alice TF", "email": "alice@example.com", "email_verified": True},
        "code-bob": {"sub": "sub_bob_2", "preferred_username": "tf_bob", "name": "Bob TF", "email": "bob@example.com", "email_verified": True},
        "code-carol": {"sub": "sub_carol_3", "preferred_username": "tf_carol", "name": "Carol TF", "email": "Carol@Example.com", "email_verified": True},
        "code-dave": {"sub": "sub_dave_4", "preferred_username": "tf_dave", "name": "Dave TF", "email": "carol@example.com", "email_verified": False},
    },
}


class _TFHandler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, obj, status=200):
        data = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path.startswith("/.well-known/openid-configuration"):
            base = f"http://127.0.0.1:{self.server.server_port}"
            return self._json({
                "issuer": base,
                "authorization_endpoint": base + "/authorize",
                "token_endpoint": base + "/token",
                "userinfo_endpoint": base + "/api/userinfo",
                "scopes_supported": ["openid", "profile", "email", "touchfish:bind"],
            })
        if self.path == "/api/userinfo":
            auth = self.headers.get("authorization", "")
            tok = auth[7:] if auth.lower().startswith("bearer ") else ""
            code = tok[len("access-"):] if tok.startswith("access-") else ""
            u = _tf_state["users"].get(code)
            if not u:
                return self._json({"error": "invalid_token"}, 401)
            return self._json(u)
        self._json({"error": "not_found"}, 404)

    def do_POST(self):
        ln = int(self.headers.get("content-length") or 0)
        raw = self.rfile.read(ln).decode()
        form = {k: v[0] for k, v in parse_qs(raw, keep_blank_values=True).items()}
        if self.path == "/token":
            _tf_state["forms"].append(form)
            code = form.get("code", "")
            if form.get("grant_type") != "authorization_code" or code not in _tf_state["users"] or form.get("client_id") != "tf_test_client":
                return self._json({"error": "invalid_grant"}, 400)
            return self._json({"access_token": "access-" + code, "token_type": "Bearer", "expires_in": 3600, "scope": form.get("scope", "openid profile email")})
        self._json({"error": "not_found"}, 404)


_tf_srv = HTTPServer(("127.0.0.1", 0), _TFHandler)
threading.Thread(target=_tf_srv.serve_forever, daemon=True).start()
_tf_base = f"http://127.0.0.1:{_tf_srv.server_port}"

r = admin.put("/api/admin/auth", json={"enabled": True, "baseUrl": _tf_base, "clientId": "tf_test_client", "scopes": "openid profile email", "allowRegister": True})
check("save touchfish auth config", r.status_code == 200 and r.json()["enabled"] is True and r.json()["effectiveRedirectUri"].endswith("/auth/touchfish/callback"), r.text[:200])
r = admin.post("/api/admin/auth/test", json={"baseUrl": _tf_base})
check("test touchfish discovery", r.status_code == 200 and r.json().get("ok") is True and r.json().get("issuer") == _tf_base, r.text[:200])
r = admin.put("/api/admin/auth", json={"baseUrl": "ftp://bad"})
check("touchfish base validated", r.status_code == 400, r.text[:120])
admin.put("/api/admin/auth", json={"baseUrl": _tf_base})
tf_anon = client()
check("auth options exposes touchfish", tf_anon.get("/auth/options").json().get("touchfish") is True, tf_anon.get("/auth/options").text[:120])
check("anonymous cannot read auth settings", tf_anon.get("/api/admin/auth").status_code == 401)

admin.put("/api/admin/config", json={"registerGift": 1_500_000})
tf_client = client()
r = tf_client.get("/auth/touchfish/start", params={"next": "/c/abc"}, follow_redirects=False)
loc = r.headers.get("location", "")
q = parse_qs(urlparse(loc).query)
check(
    "touchfish start redirects to authorize",
    r.status_code == 302 and loc.startswith(_tf_base + "/authorize?") and q.get("client_id") == ["tf_test_client"]
    and q.get("response_type") == ["code"] and q.get("code_challenge_method") == ["S256"]
    and q.get("redirect_uri", [""])[0].endswith("/auth/touchfish/callback") and q.get("state"),
    loc[:200],
)
tf_state1 = q.get("state", [""])[0]
r = tf_client.get("/auth/touchfish/callback", params={"code": "code-alice", "state": tf_state1}, follow_redirects=False)
check("touchfish callback logs in and redirects back", r.status_code == 302 and r.headers.get("location") == "/c/abc", f"{r.status_code} {r.headers.get('location')}")
me_tf = tf_client.get("/auth/me")
check(
    "touchfish login creates local user with initial balance",
    me_tf.status_code == 200 and me_tf.json()["username"] == "tf_alice" and me_tf.json()["displayName"] == "Alice TF" and me_tf.json()["balance"] == 1_500_000,
    me_tf.text[:200],
)
check(
    "touchfish stores verified email on new account",
    me_tf.json().get("email") == "alice@example.com" and me_tf.json().get("emailVerified") is True,
    me_tf.text[:200],
)
led_tf = tf_client.get("/api/billing").json()["credits"]
check("touchfish created ledger entry", any(c["kind"] == "gift" and c["amount"] == 1_500_000 and "TouchFish" in c["note"] for c in led_tf), led_tf[:3])
form = _tf_state["forms"][-1]
ver = form.get("code_verifier", "")
chal = _b64.urlsafe_b64encode(_hashlib.sha256(ver.encode("ascii")).digest()).rstrip(b"=").decode()
check("touchfish PKCE S256 verifier matches challenge", bool(ver) and 43 <= len(ver) <= 128 and chal == q.get("code_challenge", [""])[0], (ver, chal))
admin.put("/api/admin/config", json={"registerGift": 0})

tf_client2 = client()
r = tf_client2.get("/auth/touchfish/start", follow_redirects=False)
st2 = parse_qs(urlparse(r.headers["location"]).query)["state"][0]
r = tf_client2.get("/auth/touchfish/callback", params={"code": "code-alice", "state": st2}, follow_redirects=False)
check("touchfish relogin reuses account", tf_client2.get("/auth/me").json().get("username") == "tf_alice")
r = tf_client2.get("/auth/touchfish/callback", params={"code": "code-alice", "state": st2}, follow_redirects=False)
check("touchfish state single-use", r.status_code == 302 and "auth_error=" in r.headers.get("location", ""), r.headers.get("location"))
r = tf_client.get("/auth/touchfish/start", follow_redirects=False)
st3 = parse_qs(urlparse(r.headers["location"]).query)["state"][0]
r = tf_client.get("/auth/touchfish/callback", params={"state": st3, "error": "access_denied"}, follow_redirects=False)
check("touchfish denied redirects with error", r.status_code == 302 and "auth_error=denied" in r.headers.get("location", ""), r.headers.get("location"))
tf_carol = client()
r = tf_carol.get("/auth/touchfish/start", follow_redirects=False)
st_c = parse_qs(urlparse(r.headers["location"]).query)["state"][0]
r = tf_carol.get("/auth/touchfish/callback", params={"code": "code-carol", "state": st_c}, follow_redirects=False)
me_c = tf_carol.get("/auth/me")
check(
    "touchfish matches existing local user by verified email",
    r.status_code == 302 and me_c.status_code == 200 and me_c.json().get("username") == "localcarol" and me_c.json().get("emailVerified") is True,
    (r.status_code, me_c.text[:200]),
)
tf_dave = client()
r = tf_dave.get("/auth/touchfish/start", follow_redirects=False)
st_d = parse_qs(urlparse(r.headers["location"]).query)["state"][0]
r = tf_dave.get("/auth/touchfish/callback", params={"code": "code-dave", "state": st_d}, follow_redirects=False)
me_d = tf_dave.get("/auth/me")
check(
    "touchfish unverified email does not match existing account",
    me_d.status_code == 200 and me_d.json().get("username") == "tf_dave" and (me_d.json().get("email") or "") == "",
    me_d.text[:200],
)

admin.put("/api/admin/auth", json={"allowRegister": False})
tf_client3 = client()
r = tf_client3.get("/auth/touchfish/start", follow_redirects=False)
st4 = parse_qs(urlparse(r.headers["location"]).query)["state"][0]
r = tf_client3.get("/auth/touchfish/callback", params={"code": "code-bob", "state": st4}, follow_redirects=False)
check("touchfish auto-register can be disabled", r.status_code == 302 and "auth_error=not_registered" in r.headers.get("location", ""), r.headers.get("location"))
admin.put("/api/admin/auth", json={"allowRegister": True, "enabled": False})
check("touchfish disabled hides login option", client().get("/auth/options").json().get("touchfish") is False)
r = client().get("/auth/touchfish/start", follow_redirects=False)
check("touchfish start disabled when off", r.status_code == 400, str(r.status_code))
_tf_srv.shutdown()

# --- answer feedback (赞 / 踩) ---
fb_chat = stu.post("/api/chats", json={"mode": "general"}).json()
code_f, ev_f, res_f = stream_send(stu, fb_chat["id"], {"parts": [{"type": "text", "text": "给我讲讲导数"}]})
fd = stu.get(f"/api/chats/{fb_chat['id']}").json()
um = fd["messages"][0]
am = fd["messages"][-1]
check("assistant reply exists for feedback", code_f == 200 and am["role"] == "assistant", am.get("id"))
check("no feedback by default", am["metadata"].get("feedback") in (None, ""), str(am.get("metadata"))[:150])
r = stu.post(f"/api/messages/{am['id']}/feedback", json={"rating": "up"})
check("thumbs up saved", r.status_code == 200 and r.json()["rating"] == "up", r.text[:120])
d2 = stu.get(f"/api/chats/{fb_chat['id']}").json()
check("feedback persisted in message metadata", d2["messages"][-1]["metadata"].get("feedback") == "up", str(d2["messages"][-1].get("metadata"))[:150])
r = stu.post(f"/api/messages/{am['id']}/feedback", json={"rating": "down"})
check("thumbs updated to down", r.status_code == 200 and r.json()["rating"] == "down", r.text[:120])
check("student cannot read feedback admin", stu.get("/api/admin/feedback").status_code == 403)
ad_fb = admin.get("/api/admin/feedback").json()
hit_fb = [it for it in ad_fb["items"] if it["messageId"] == am["id"]]
check(
    "admin sees answer feedback",
    len(hit_fb) == 1 and hit_fb[0]["rating"] == "down" and hit_fb[0]["username"] == "xiaoming"
    and hit_fb[0]["chatId"] == fb_chat["id"] and hit_fb[0]["preview"],
    str(hit_fb)[:220],
)
check("feedback counts exposed", ad_fb["down"] >= 1 and ad_fb["up"] >= 0, (ad_fb["up"], ad_fb["down"]))
r = stu.post(f"/api/messages/{am['id']}/feedback", json={"rating": None})
check("feedback can be cleared", r.status_code == 200 and r.json()["rating"] is None, r.text[:120])
ad_fb2 = admin.get("/api/admin/feedback").json()
check("cleared feedback removed from admin", not any(it["messageId"] == am["id"] for it in ad_fb2["items"]), str(ad_fb2["items"])[:150])
check("invalid feedback rating rejected", stu.post(f"/api/messages/{am['id']}/feedback", json={"rating": "meh"}).status_code == 400)
check("feedback on user message rejected", stu.post(f"/api/messages/{um['id']}/feedback", json={"rating": "up"}).status_code == 400)
other = client()
login(other, "newbie", "password123")
r = other.post(f"/api/messages/{am['id']}/feedback", json={"rating": "up"})
check("feedback on someone else's message rejected", r.status_code == 404, str(r.status_code))

# --- risk reports (report_risk) visible to admin ---
risk_chat = stu.post("/api/chats", json={"mode": "general"}).json()
code_r, ev_r, res_r = stream_send(stu, risk_chat["id"], {"parts": [{"type": "text", "text": "请做一次风险上报测试"}]})
rd = stu.get(f"/api/chats/{risk_chat['id']}").json()
rtool = [p for p in rd["messages"][-1]["parts"] if p["type"] == "tool" and p["toolName"] == "report_risk"]
check("mock triggers report_risk tool", code_r == 200 and len(rtool) >= 1, str(rtool)[:200])
check("student cannot read risk reports", stu.get("/api/admin/risk-reports").status_code == 403)
rr = admin.get("/api/admin/risk-reports").json()["reports"]
hit_rr = [x for x in rr if x["chatId"] == risk_chat["id"]]
check(
    "admin sees risk report",
    len(hit_rr) == 1 and hit_rr[0]["username"] == "xiaoming" and hit_rr[0]["category"] == "harmful"
    and hit_rr[0]["evidence"] and hit_rr[0]["chatTitle"] and hit_rr[0]["displayName"] == "小明",
    str(hit_rr)[:250],
)

print()
print("TOTAL FAILURES:", len(FAIL), FAIL)
sys.exit(1 if FAIL else 0)
