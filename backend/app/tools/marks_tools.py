"""marks: the AI's tool for the notebook / memory space (highlights, notes, cards, tags)."""
import json

from ..services import memory_service as ms
from .context import ToolContext, ToolError, register


def _clip(s: str, n: int = 200) -> str:
    s = str(s or "")
    return s if len(s) <= n else s[:n] + "…"


@register(
    "marks",
    "笔记与记忆空间工具（跨对话持久保存）：查看/搜索划线、读写批注、管理标签、查看与创建笔记、把划线加入或移出记忆空间、"
    "查看/制作/修改记忆卡片（挖空卡 {{答案}} 1–16 处、提问卡问题 4–300 字、背面 ≤1500 字）、按状态筛选（in 在记忆中 / due 今日待复习 / mastered 已掌握）。"
    "未经同学明确要求，不要新建/修改/删除其笔记、卡片、标签、划线批注或记忆状态；讲完知识可询问「要不要整理成笔记或记忆卡？」。"
    "修改笔记或卡片前先读取最新内容拿到 rev，再带 expect_rev 修改（改批注先填 expect_note；版本冲突时重新读取，不能覆盖同学刚改的内容）。"
    "action 取值：list(划线) / get(单条划线含关联卡片) / tags(标签) / tag(批量打标签) / update(改批注) / memory(加入或移出记忆空间) / "
    "notes(笔记列表) / note_get(读笔记全文) / note(new|edit|drop 笔记，标题≤60 正文≤5000) / cards(卡片列表) / card_get(读卡片) / card(new|edit|drop 卡片)。",
    {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["list", "get", "tags", "tag", "update", "memory", "notes", "note_get", "note", "cards", "card_get", "card"]},
            "query": {"type": "string"},
            "tags": {"type": "array", "items": {"type": "string"}, "description": "按标签筛选（传入标签 id 或标题均可）"},
            "chat_id": {"type": "string"},
            "limit": {"type": "integer"},
            "offset": {"type": "integer"},
            "id": {"type": "string", "description": "划线 id / 笔记 id"},
            "ids": {"type": "array", "items": {"type": "string"}, "description": "划线 id 列表"},
            "note_ids": {"type": "array", "items": {"type": "string"}},
            "card_id": {"type": "string"},
            "card_ids": {"type": "array", "items": {"type": "string"}},
            "memory": {"type": "string", "enum": ["in", "out"], "description": "筛选：in 在记忆中 / out 不在记忆中"},
            "state": {"type": "string", "enum": ["in", "due", "mastered"], "description": "卡片状态筛选"},
            "author": {"type": "string", "enum": ["auto", "ai", "student"]},
            "add_tags": {"type": "array", "items": {"type": "string"}},
            "remove_tags": {"type": "array", "items": {"type": "string"}},
            "note": {"type": "string", "description": "批注内容（≤500 字）"},
            "expect_note": {"type": "string", "description": "修改批注前先核对现有批注，不一致时工具会提示"},
            "into": {"type": "string", "enum": ["add", "remove"]},
            "op": {"type": "string", "enum": ["new", "edit", "drop"]},
            "title": {"type": "string"},
            "body": {"type": "string"},
            "sources": {"type": "array", "items": {"type": "object"}},
            "expect_rev": {"type": "integer"},
            "front": {"type": "string", "description": "挖空卡正面，用 {{答案}} 标出挖空处"},
            "question": {"type": "string", "description": "提问卡的问题"},
            "back": {"type": "string", "description": "背面答案"},
            "cards": {"type": "array", "items": {"type": "object"}, "description": "批量新建卡片（最多 20 张），每项含 front/question/back/tags/note_id/highlight_id/chat_id/message_id"},
            "note_id": {"type": "string"},
            "highlight_id": {"type": "string"},
        },
        "required": ["action"],
    },
    label=lambda a: {
        "list": "查看划线", "get": "查看划线", "tags": "查看标签", "tag": "整理标签", "update": "整理划线", "memory": "加入记忆空间",
        "notes": "查看笔记本", "note_get": "查看笔记本", "note": "写笔记", "cards": "查看记忆卡片", "card_get": "查看记忆卡片", "card": "制作记忆卡",
    }.get(a.get("action") or "", "整理笔记"),
)
def tool_marks(ctx: ToolContext, args: dict) -> str:
    action = str(args.get("action") or "")
    u = ctx.username

    def resolve_tags(names_or_ids: list[str] | None) -> list[str]:
        if not names_or_ids:
            return []
        ids = []
        tags = ms.list_tags(u)
        by_id = {t["id"]: t for t in tags}
        by_title = {t["title"]: t for t in tags}
        for t in names_or_ids:
            t = str(t)
            if t in by_id:
                ids.append(t)
            elif t in by_title:
                ids.append(by_title[t]["id"])
        return ids

    if action == "list":
        items = ms.list_highlights(u, query=str(args.get("query") or ""), chat_id=str(args.get("chat_id") or ""),
                                    memory=str(args.get("memory") or ""))
        tag_ids = resolve_tags(args.get("tags"))
        if tag_ids:
            items = [h for h in items if all(t in h["tags"] for t in tag_ids)]
        limit = min(int(args.get("limit") or 15), 30)
        offset = max(0, int(args.get("offset") or 0))
        items = items[offset:offset + limit]
        if not items:
            return "没有符合条件的划线。"
        lines = []
        tag_map = {t["id"]: t["title"] for t in ms.list_tags(u)}
        for h in items:
            mem = h.get("memory")
            state = "未加入记忆" if not mem else ("已移出" if mem.get("left") else ("已掌握" if mem.get("mastered") else "记忆中"))
            lines.append(
                f"- [{h['id']}] 「{_clip(h['text'], 120)}」\n  批注：{h['note'] or '（无）'}\n  标签：{', '.join(tag_map.get(t, t) for t in h['tags']) or '无'}；状态：{state}；时间：{h['createdAt']}"
            )
        return f"共 {len(items)} 条划线：\n" + "\n".join(lines)

    if action == "get":
        hid = str(args.get("id") or "")
        h = ms.get_highlight(u, hid)
        if not h:
            raise ToolError("划线不存在")
        cards = [c for c in ms.list_cards(u, limit=500) if c.get("highlightId") == hid]
        tag_map = {t["id"]: t["title"] for t in ms.list_tags(u)}
        out = {
            "id": h["id"], "text": h["text"], "before": h["before"], "after": h["after"], "note": h["note"],
            "tags": [tag_map.get(t, t) for t in h["tags"]], "chatId": h["chatId"], "messageId": h["messageId"],
            "memory": h["memory"], "snapshot": h["snapshot"],
            "cards": [{"id": c["id"], "prompt": c["prompt"], "back": c["back"], "mastered": c["mastered"], "left": c["left"]} for c in cards],
        }
        return json.dumps(out, ensure_ascii=False)[:8000]

    if action == "tags":
        tags = ms.list_tags(u)
        counts: dict[str, int] = {}
        for h in ms.list_highlights(u):
            for t in h["tags"]:
                counts[t] = counts.get(t, 0) + 1
        for n in ms.list_notes(u):
            for t in n["tags"]:
                counts[t] = counts.get(t, 0) + 1
        return "标签：" + ("、".join(f"{t['title']}({counts.get(t['id'], 0)})" for t in tags) if tags else "暂无标签")

    if action == "tag":
        ids = [str(x) for x in (args.get("ids") or ([args.get("id")] if args.get("id") else []))]
        add_ids = ms.ensure_tags(u, args.get("add_tags") or [])
        remove_ids = ms.ensure_tags(u, args.get("remove_tags") or [])
        changed = 0
        full_warn = []
        for hid in ids:
            h = ms.get_highlight(u, hid)
            if not h:
                continue
            tags = list(h["tags"])
            for t in remove_ids:
                if t in tags:
                    tags.remove(t)
            for t in add_ids:
                if t not in tags:
                    if len(tags) >= ms.MAX_TAGS_PER_ITEM:
                        full_warn.append(hid)
                        break
                    tags.append(t)
            ms.update_highlight(u, hid, {"tags": tags})
            changed += 1
        msg = f"已更新 {changed} 条划线的标签。"
        if full_warn:
            msg += f"\n注意：{len(full_warn)} 条已有 10 个标签，超出部分未添加。"
        return msg

    if action == "update":
        hid = str(args.get("id") or "")
        h = ms.get_highlight(u, hid)
        if not h:
            raise ToolError("划线不存在")
        note = str(args.get("note") or "").strip()
        if len(note) > 500:
            raise ToolError("批注最多 500 字")
        expect = args.get("expect_note")
        if expect is not None and str(expect).strip() != h["note"]:
            return f"当前批注与 expect_note 不一致，未修改。现有批注：「{h['note']}」"
        ms.update_highlight(u, hid, {"note": note})
        return f"已更新划线 {hid} 的批注。"

    if action == "memory":
        ids = [str(x) for x in (args.get("ids") or ([args.get("id")] if args.get("id") else []))][:50]
        into = str(args.get("into") or "add")
        done = 0
        for hid in ids:
            try:
                if into == "remove":
                    ms.remove_from_memory(u, hid)
                else:
                    ms.add_to_memory(u, hid)
                done += 1
            except ValueError:
                continue
        return f"已将 {done} 条划线{'加入' if into != 'remove' else '移出'}记忆空间。" + ("新卡片明天开始复习。" if into != "remove" else "")

    if action == "notes":
        notes = ms.list_notes(u, query=str(args.get("query") or ""))
        limit = min(int(args.get("limit") or 5), 5)
        offset = max(0, int(args.get("offset") or 0))
        sliced = notes[offset:offset + limit]
        if not sliced:
            return "没有符合条件的笔记。"
        tag_map = {t["id"]: t["title"] for t in ms.list_tags(u)}
        lines = [f"共 {len(notes)} 条笔记（显示 {offset + 1}-{offset + len(sliced)}）："]
        for n in sliced:
            lines.append(f"- [{n['id']}] 《{n['title']}》（rev {n['rev']}，{n['cardCount']} 张卡片，标签：{', '.join(tag_map.get(t, t) for t in n['tags']) or '无'}）\n  摘要：{_clip(n['preview'], 100)}")
        return "\n".join(lines)

    if action == "note_get":
        n = ms.get_note(u, str(args.get("id") or ""))
        if not n:
            raise ToolError("笔记不存在")
        tag_map = {t["id"]: t["title"] for t in ms.list_tags(u)}
        out = {
            "id": n["id"], "title": n["title"], "body": n["body"], "rev": n["rev"], "tags": [tag_map.get(t, t) for t in n["tags"]],
            "sources": n["sources"], "tutorMade": n["tutorMade"], "updatedAt": n["updatedAt"],
            "cards": [{"id": c["id"], "prompt": c["prompt"], "back": c["back"], "mastered": c["mastered"], "left": c["left"]} for c in n["cards"]],
        }
        return json.dumps(out, ensure_ascii=False)

    if action == "note":
        op = str(args.get("op") or "new")
        if op == "drop":
            nid = str(args.get("id") or "")
            note = ms.get_note(u, nid)
            if not note:
                raise ToolError("笔记不存在")
            if not note["tutorMade"] and not args.get("force"):
                raise ToolError("这是同学自己写的笔记，未经同意不能删除。")
            ms.delete_note(u, nid)
            return f"已删除笔记《{note['title']}》。"
        if op == "edit":
            nid = str(args.get("id") or "")
            patch: dict = {}
            if args.get("title") is not None:
                patch["title"] = args.get("title")
            if args.get("body") is not None:
                patch["body"] = args.get("body")
            if args.get("tags") is not None:
                patch["tags"] = args.get("tags")
            if args.get("sources") is not None:
                patch["sources"] = args.get("sources")
            if args.get("expect_rev") is not None:
                patch["expect_rev"] = args.get("expect_rev")
            res = ms.update_note(u, nid, patch)
            if res.get("conflict"):
                return f"笔记已在别处修改（当前 rev {res['rev']}），请重新读取后再编辑。"
            return f"已更新笔记《{res['title']}》（rev {res['rev']}）。"
        sources = args.get("sources") or []
        for s in sources:
            if isinstance(s, dict) and s.get("mark_id") and not s.get("markId"):
                s["markId"] = s["mark_id"]
        note = ms.create_note(u, {
            "title": str(args.get("title") or "未命名笔记"),
            "body": str(args.get("body") or ""),
            "sources": sources,
            "tags": args.get("tags") or [],
            "chat_id": ctx.chat_id,
            "tutor_made": bool(args.get("tutor_made", True)),
        })
        return f"已创建笔记 [{note['id']}]《{note['title']}》（rev {note['rev']}）。"

    if action == "cards":
        state = str(args.get("state") or "")
        state_map = {"in": "memory", "due": "memory", "mastered": "mastered"}
        cards = ms.list_cards(u, query=str(args.get("query") or ""), state=state_map.get(state, "all"),
                              chat_id=str(args.get("chat_id") or ""), limit=300)
        if state == "due":
            today = ms.today_str()
            cards = [c for c in cards if c["dueDay"] and c["dueDay"] <= today]
        if state == "in":
            cards = [c for c in cards if c["dueDay"]]
        limit = min(int(args.get("limit") or 15), 30)
        offset = max(0, int(args.get("offset") or 0))
        sliced = cards[offset:offset + limit]
        if not sliced:
            return "没有符合条件的卡片。"
        tag_map = {t["id"]: t["title"] for t in ms.list_tags(u)}
        lines = [f"共 {len(cards)} 张卡片（显示 {offset + 1}-{offset + len(sliced)}）："]
        for c in sliced:
            p = c["prompt"]
            if p.get("kind") == "blanks":
                front = p["text"][:p["blanks"][0][0]] + "【…】" + p["text"][p["blanks"][0][1]:] if p.get("blanks") else p["text"]
            elif p.get("kind") == "question":
                front = "问：" + p.get("question", "")
            else:
                front = "（划线卡）" + _clip((c.get("highlight") or {}).get("text", ""), 80)
            status = "已移出" if c["left"] else ("已掌握" if c["mastered"] else f"tier{c['tier']} 下次 {c['dueDay'] or '—'}")
            lines.append(f"- [{c['id']}] {_clip(front, 100)} | 背面：{_clip(c['back'] or '（空）', 60)} | {status} | 标签：{', '.join(tag_map.get(t, t) for t in c['tags']) or '无'}")
        return "\n".join(lines)

    if action == "card_get":
        ids = [str(x) for x in (args.get("card_ids") or ([args.get("card_id")] if args.get("card_id") else []))][:10]
        cards = []
        for cid in ids:
            c = ms.get_card(u, cid)
            if c:
                cards.append({"id": c["id"], "prompt": c["prompt"], "back": c["back"], "mastered": c["mastered"], "left": c["left"],
                              "tags": c["tags"], "dueDay": c["dueDay"], "tier": c["tier"], "highlight": c.get("highlight"), "origin": c["origin"]})
        return json.dumps(cards, ensure_ascii=False)[:10000] if cards else "没有找到这些卡片。"

    if action == "card":
        op = str(args.get("op") or "new")
        if op == "drop":
            ids = [str(x) for x in (args.get("card_ids") or ([args.get("card_id")] if args.get("card_id") else []))][:20]
            for cid in ids:
                try:
                    ms.delete_card(u, cid)
                except ValueError:
                    continue
            return f"已将 {len(ids)} 张卡片移出记忆空间。"
        if op == "edit":
            cid = str(args.get("card_id") or args.get("card_ids", [""])[0] or "")
            patch: dict = {}
            if args.get("front") is not None:
                patch["front"] = args.get("front")
            if args.get("question") is not None:
                patch["question"] = args.get("question")
            if args.get("back") is not None:
                patch["back"] = args.get("back")
            if args.get("tags") is not None:
                patch["tags"] = args.get("tags")
            res = ms.update_card(u, cid, patch)
            if res.get("conflict"):
                return f"卡片已在别处修改（当前 rev {res['rev']}），请重新读取后再编辑。"
            return f"已更新卡片 {cid}（rev {res['rev']}）。"
        batch = args.get("cards") or []
        if args.get("front") or args.get("question"):
            batch = [{
                "front": args.get("front"), "question": args.get("question"), "back": args.get("back"),
                "tags": args.get("tags"), "note_id": args.get("note_id"), "highlight_id": args.get("highlight_id"),
                "chat_id": ctx.chat_id, "message_id": ctx.message_id, "author": args.get("author") or "ai",
            }] + list(batch)
        batch = batch[:20]
        if not batch:
            raise ToolError("请提供 front 或 question（或 cards 批量数组）")
        created = []
        errors = []
        for item in batch:
            if not isinstance(item, dict):
                continue
            try:
                item = dict(item)
                item.setdefault("author", "ai")
                if not item.get("origin") and (item.get("chat_id") or ctx.chat_id):
                    item["origin"] = {"chatId": item.get("chat_id") or ctx.chat_id, "messageId": item.get("message_id") or ctx.message_id}
                c = ms.create_card(u, item)
                created.append(c["id"])
            except ValueError as e:
                errors.append(str(e))
        msg = f"已创建 {len(created)} 张卡片（明天开始复习）：" + "、".join(created)
        if errors:
            msg += "\n未创建：" + "；".join(errors)
        return msg

    raise ToolError(f"未知 action：{action}")
