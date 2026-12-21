"""Persistent memory: highlights, annotations, notes, tags, cards, decks, spaced review."""
import json
from typing import Any

from ..db import get_db, json_loads, now_ms
from ..security import add_days, new_id, today_str

TIER_DAYS = [1, 3, 7, 15, 30, 60]  # tier 0..5; >=6 means mastered (>90 days would be tier 6=90)
TIER_DAYS_FULL = [1, 3, 7, 15, 30, 60, 90]
MAX_TAGS_PER_ITEM = 10
MAX_TAGS = 100
MAX_TAG_TITLE = 20
MAX_HIGHLIGHT_TEXT = 1500
MAX_NOTE_TITLE = 60
MAX_NOTE_BODY = 5000
MAX_CARD_TEXT = 1500
MAX_QUESTION = 300
MAX_BLANKS = 16


def _row(r) -> dict:
    return {k: r[k] for k in r.keys()}


# ---------------------------------------------------------------------------
# tags
# ---------------------------------------------------------------------------

def list_tags(username: str) -> list[dict]:
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM tags WHERE username=? ORDER BY created_at", (username,)).fetchall()
    return [{"id": r["id"], "title": r["title"]} for r in rows]


def create_tag(username: str, title: str) -> dict:
    title = (title or "").strip()
    if not title or len(title) > MAX_TAG_TITLE:
        raise ValueError(f"标签名需为 1–{MAX_TAG_TITLE} 个字")
    with get_db() as conn:
        count = conn.execute("SELECT COUNT(*) c FROM tags WHERE username=?", (username,)).fetchone()["c"]
        if count >= MAX_TAGS:
            raise ValueError(f"最多创建 {MAX_TAGS} 个标签")
        row = conn.execute("SELECT * FROM tags WHERE username=? AND title=?", (username, title)).fetchone()
        if row:
            return {"id": row["id"], "title": row["title"]}
        tid = "tag_" + new_id()
        conn.execute("INSERT INTO tags(id, username, title, created_at) VALUES(?,?,?,?)", (tid, username, title, now_ms()))
    return {"id": tid, "title": title}


def rename_tag(username: str, tag_id: str, title: str) -> dict:
    title = (title or "").strip()
    if not title or len(title) > MAX_TAG_TITLE:
        raise ValueError(f"标签名需为 1–{MAX_TAG_TITLE} 个字")
    with get_db() as conn:
        row = conn.execute("SELECT * FROM tags WHERE id=? AND username=?", (tag_id, username)).fetchone()
        if not row:
            raise ValueError("标签不存在")
        conn.execute("UPDATE tags SET title=? WHERE id=?", (title, tag_id))
    return {"id": tag_id, "title": title}


def remove_tag(username: str, tag_id: str) -> None:
    with get_db() as conn:
        conn.execute("DELETE FROM tags WHERE id=? AND username=?", (tag_id, username))
        for table in ("highlights", "notes", "cards", "decks"):
            rows = conn.execute(f"SELECT id, tags FROM {table} WHERE username=?", (username,)).fetchall()
            for r in rows:
                tags = json_loads(r["tags"], [])
                if tag_id in tags:
                    tags = [t for t in tags if t != tag_id]
                    conn.execute(f"UPDATE {table} SET tags=? WHERE id=?", (json.dumps(tags), r["id"]))


def ensure_tags(username: str, titles: list[str]) -> list[str]:
    """Create tags by title if needed; returns tag ids."""
    ids: list[str] = []
    for t in titles or []:
        title = str(t or "").strip()[:MAX_TAG_TITLE]
        if not title:
            continue
        try:
            tag = create_tag(username, title)
            if tag["id"] not in ids:
                ids.append(tag["id"])
        except ValueError:
            continue
    return ids[:MAX_TAGS_PER_ITEM]


# ---------------------------------------------------------------------------
# highlights
# ---------------------------------------------------------------------------

def _highlight_dict(conn, r) -> dict:
    cards = conn.execute("SELECT * FROM cards WHERE highlight_id=?", (r["id"],)).fetchall()
    mem = None
    for c in cards:
        mem = {
            "cardId": c["id"],
            "mastered": bool(c["mastered"]),
            "left": bool(c["left"]),
            "tier": c["tier"],
            "dueDay": c["due_day"],
        }
        break
    return {
        "id": r["id"],
        "chatId": r["chat_id"],
        "messageId": r["message_id"],
        "text": r["text"],
        "before": r["before"],
        "after": r["after"],
        "shown": r["shown"],
        "snapshot": json_loads(r["snapshot"], {}),
        "note": r["note"],
        "tags": json_loads(r["tags"], []),
        "createdAt": r["created_at"],
        "updatedAt": r["updated_at"],
        "memory": mem,
    }


def create_highlight(username: str, data: dict) -> dict:
    text = str(data.get("text") or "").strip()
    if not text:
        raise ValueError("划线内容不能为空")
    if len(text) > MAX_HIGHLIGHT_TEXT:
        raise ValueError(f"所选内容过长，请缩小划线范围（最多 {MAX_HIGHLIGHT_TEXT} 字）")
    hid = data.get("id") or ("hl_" + new_id())
    now = now_ms()
    tags = [t for t in (data.get("tags") or []) if isinstance(t, str)][:MAX_TAGS_PER_ITEM]
    with get_db() as conn:
        conn.execute(
            """INSERT INTO highlights(id, username, chat_id, message_id, text, before, after, shown, snapshot, note, tags, created_at, updated_at)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                hid, username, str(data.get("chatId") or ""), str(data.get("messageId") or ""), text,
                str(data.get("before") or "")[:64], str(data.get("after") or "")[:64],
                str(data.get("shown") or "")[:3000], json.dumps(data.get("snapshot") or {}, ensure_ascii=False),
                str(data.get("note") or "").strip()[:500], json.dumps(tags), now, now,
            ),
        )
        row = conn.execute("SELECT * FROM highlights WHERE id=?", (hid,)).fetchone()
        return _highlight_dict(conn, row)


def list_highlights(username: str, query: str = "", chat_id: str = "", tag_id: str = "", memory: str = "") -> list[dict]:
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM highlights WHERE username=? ORDER BY created_at DESC", (username,)).fetchall()
        out = []
        q = (query or "").strip().lower()
        for r in rows:
            d = _highlight_dict(conn, r)
            if q and q not in d["text"].lower() and q not in d["note"].lower():
                continue
            if chat_id and d["chatId"] != chat_id:
                continue
            if tag_id and tag_id not in d["tags"]:
                continue
            if memory == "in" and not (d["memory"] and not d["memory"]["left"]):
                continue
            if memory == "out" and (d["memory"] and not d["memory"]["left"]):
                continue
            out.append(d)
        return out


def get_highlight(username: str, highlight_id: str) -> dict | None:
    with get_db() as conn:
        r = conn.execute("SELECT * FROM highlights WHERE id=? AND username=?", (highlight_id, username)).fetchone()
        return _highlight_dict(conn, r) if r else None


def update_highlight(username: str, highlight_id: str, patch: dict) -> dict:
    with get_db() as conn:
        r = conn.execute("SELECT * FROM highlights WHERE id=? AND username=?", (highlight_id, username)).fetchone()
        if not r:
            raise ValueError("划线不存在")
        sets: list[str] = []
        vals: list[Any] = []
        if "note" in patch:
            note = str(patch["note"] or "").strip()[:500]
            sets.append("note=?")
            vals.append(note)
        if "tags" in patch:
            tags = [t for t in (patch["tags"] or []) if isinstance(t, str)][:MAX_TAGS_PER_ITEM]
            sets.append("tags=?")
            vals.append(json.dumps(tags))
        if "shown" in patch:
            sets.append("shown=?")
            vals.append(str(patch["shown"] or "")[:3000])
        if sets:
            sets.append("updated_at=?")
            vals.append(now_ms())
            vals.extend([highlight_id, username])
            conn.execute(f"UPDATE highlights SET {', '.join(sets)} WHERE id=? AND username=?", vals)
        row = conn.execute("SELECT * FROM highlights WHERE id=?", (highlight_id,)).fetchone()
        return _highlight_dict(conn, row)


def remove_highlight(username: str, highlight_id: str) -> None:
    with get_db() as conn:
        h = conn.execute("SELECT id FROM highlights WHERE id=? AND username=?", (highlight_id, username)).fetchone()
        if not h:
            raise ValueError("划线不存在")
        conn.execute("DELETE FROM highlights WHERE id=?", (highlight_id,))
        # cards created from this highlight remain but lose link
        conn.execute("UPDATE cards SET highlight_id='' WHERE highlight_id=?", (highlight_id,))


def add_to_memory(username: str, highlight_id: str) -> dict:
    with get_db() as conn:
        h = conn.execute("SELECT * FROM highlights WHERE id=? AND username=?", (highlight_id, username)).fetchone()
        if not h:
            raise ValueError("划线不存在")
        existing = conn.execute("SELECT * FROM cards WHERE highlight_id=? AND username=?", (highlight_id, username)).fetchone()
        if existing:
            if existing["left"]:
                conn.execute("UPDATE cards SET left=0, left_at=NULL, updated_at=? WHERE id=?", (now_ms(), existing["id"]))
                existing = conn.execute("SELECT * FROM cards WHERE id=?", (existing["id"],)).fetchone()
            return _card_row(conn, existing)
        cid = "card_" + new_id()
        now = now_ms()
        origin = json.dumps({"chatId": h["chat_id"], "messageId": h["message_id"]}, ensure_ascii=False)
        conn.execute(
            """INSERT INTO cards(id, username, note_id, highlight_id, prompt, back, asked, origin, author, tier, reviews,
                mastered, left, due_day, skipped_day, tags, decks, rev, created_at, updated_at)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                cid, username, "", highlight_id, json.dumps({"kind": "source"}), h["note"] or "", "",
                origin, "rule", 0, 0, 0, 0, add_days(today_str(), 1), "", h["tags"], "[]", 1, now, now,
            ),
        )
        row = conn.execute("SELECT * FROM cards WHERE id=?", (cid,)).fetchone()
        return _card_row(conn, row)


def remove_from_memory(username: str, highlight_id: str) -> None:
    with get_db() as conn:
        c = conn.execute("SELECT * FROM cards WHERE highlight_id=? AND username=?", (highlight_id, username)).fetchone()
        if c:
            conn.execute("UPDATE cards SET left=1, left_at=?, updated_at=? WHERE id=?", (now_ms(), now_ms(), c["id"]))


# ---------------------------------------------------------------------------
# notes
# ---------------------------------------------------------------------------

def _note_dict(conn, r, full: bool = False) -> dict:
    cards = conn.execute("SELECT * FROM cards WHERE note_id=? AND left=0", (r["id"],)).fetchall()
    out = {
        "id": r["id"],
        "title": r["title"],
        "preview": (r["body"] or "")[:180],
        "tags": json_loads(r["tags"], []),
        "chatId": r["chat_id"],
        "tutorMade": bool(r["tutor_made"]),
        "studentAt": r["student_at"],
        "deletedAt": r["deleted_at"],
        "rev": r["rev"],
        "cardCount": len(cards),
        "createdAt": r["created_at"],
        "updatedAt": r["updated_at"],
    }
    if full:
        out["body"] = r["body"]
        out["sources"] = json_loads(r["sources"], [])
        out["cards"] = [_card_row(conn, c) for c in cards]
    return out


def list_notes(username: str, query: str = "", deleted: bool = False) -> list[dict]:
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM notes WHERE username=? ORDER BY updated_at DESC", (username,)).fetchall()
        out = []
        q = (query or "").strip().lower()
        for r in rows:
            if deleted:
                if not r["deleted_at"]:
                    continue
            else:
                if r["deleted_at"]:
                    continue
            if q and q not in r["title"].lower() and q not in r["body"].lower():
                continue
            out.append(_note_dict(conn, r))
        return out


def get_note(username: str, note_id: str) -> dict | None:
    with get_db() as conn:
        r = conn.execute("SELECT * FROM notes WHERE id=? AND username=?", (note_id, username)).fetchone()
        return _note_dict(conn, r, full=True) if r else None


def create_note(username: str, data: dict) -> dict:
    title = str(data.get("title") or "").strip()[:MAX_NOTE_TITLE] or "未命名笔记"
    body = str(data.get("body") or "")
    if len(body) > MAX_NOTE_BODY:
        raise ValueError(f"正文最多 {MAX_NOTE_BODY} 字")
    nid = data.get("id") or ("note_" + new_id())
    now = now_ms()
    tags = data.get("tags") or []
    if isinstance(tags, list) and tags and isinstance(tags[0], str) and not tags[0].startswith("tag_"):
        tags = ensure_tags(username, tags)
    sources = data.get("sources") or []
    with get_db() as conn:
        conn.execute(
            """INSERT INTO notes(id, username, title, body, sources, tags, chat_id, tutor_made, student_at, rev, created_at, updated_at)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                nid, username, title, body, json.dumps(sources, ensure_ascii=False),
                json.dumps(tags or []), str(data.get("chat_id") or data.get("chatId") or ""),
                1 if data.get("tutor_made") or data.get("tutorMade") else 0,
                None if data.get("tutor_made") or data.get("tutorMade") else now,
                1, now, now,
            ),
        )
        row = conn.execute("SELECT * FROM notes WHERE id=?", (nid,)).fetchone()
        return _note_dict(conn, row, full=True)


def update_note(username: str, note_id: str, patch: dict) -> dict:
    with get_db() as conn:
        r = conn.execute("SELECT * FROM notes WHERE id=? AND username=?", (note_id, username)).fetchone()
        if not r:
            raise ValueError("笔记不存在")
        if patch.get("restore"):
            conn.execute("UPDATE notes SET deleted_at=NULL, updated_at=? WHERE id=?", (now_ms(), note_id))
            r = conn.execute("SELECT * FROM notes WHERE id=?", (note_id,)).fetchone()
            return _note_dict(conn, r, full=True)
        expect_rev = patch.get("expect_rev")
        if expect_rev is not None and int(expect_rev) != r["rev"]:
            out = _note_dict(conn, r, full=True)
            out["conflict"] = True
            return out
        sets: list[str] = []
        vals: list[Any] = []
        if "title" in patch:
            title = str(patch["title"] or "").strip()[:MAX_NOTE_TITLE] or "未命名笔记"
            sets.append("title=?")
            vals.append(title)
        if "body" in patch:
            body = str(patch["body"] or "")
            if len(body) > MAX_NOTE_BODY:
                raise ValueError(f"正文最多 {MAX_NOTE_BODY} 字")
            sets.append("body=?")
            vals.append(body)
        if "tags" in patch:
            tags = patch["tags"] or []
            if isinstance(tags, list) and tags and isinstance(tags[0], str) and not tags[0].startswith("tag_"):
                tags = ensure_tags(username, tags)
            sets.append("tags=?")
            vals.append(json.dumps(tags[:MAX_TAGS_PER_ITEM]))
        if "sources" in patch:
            sets.append("sources=?")
            vals.append(json.dumps(patch["sources"] or [], ensure_ascii=False))
        if "deleted" in patch:
            sets.append("deleted_at=?")
            vals.append(now_ms() if patch["deleted"] else None)
        sets.append("rev=rev+1")
        sets.append("student_at=?")
        vals.append(now_ms())
        sets.append("updated_at=?")
        vals.append(now_ms())
        vals.extend([note_id, username])
        conn.execute(f"UPDATE notes SET {', '.join(sets)} WHERE id=? AND username=?", vals)
        row = conn.execute("SELECT * FROM notes WHERE id=?", (note_id,)).fetchone()
        return _note_dict(conn, row, full=True)


def delete_note(username: str, note_id: str) -> dict:
    with get_db() as conn:
        r = conn.execute("SELECT * FROM notes WHERE id=? AND username=?", (note_id, username)).fetchone()
        if not r:
            raise ValueError("笔记不存在")
        conn.execute("UPDATE notes SET deleted_at=?, updated_at=? WHERE id=?", (now_ms(), now_ms(), note_id))
        row = conn.execute("SELECT * FROM notes WHERE id=?", (note_id,)).fetchone()
        return _note_dict(conn, row)


# ---------------------------------------------------------------------------
# cards
# ---------------------------------------------------------------------------

def _card_row(conn, r) -> dict:
    prompt = json_loads(r["prompt"], {"kind": "source"})
    d = {
        "id": r["id"],
        "noteId": r["note_id"] or None,
        "highlightId": r["highlight_id"] or None,
        "prompt": prompt,
        "back": r["back"],
        "asked": r["asked"],
        "origin": json_loads(r["origin"], {}),
        "author": r["author"],
        "tier": r["tier"],
        "reviews": r["reviews"],
        "mastered": bool(r["mastered"]),
        "left": bool(r["left"]),
        "dueDay": r["due_day"],
        "skippedDay": r["skipped_day"],
        "tags": json_loads(r["tags"], []),
        "decks": json_loads(r["decks"], []),
        "rev": r["rev"],
        "createdAt": r["created_at"],
        "updatedAt": r["updated_at"],
    }
    if r["highlight_id"]:
        h = conn.execute("SELECT * FROM highlights WHERE id=?", (r["highlight_id"],)).fetchone()
        if h:
            d["highlight"] = {
                "chatId": h["chat_id"], "messageId": h["message_id"], "text": h["text"],
                "before": h["before"], "after": h["after"], "note": h["note"],
                "snapshot": json_loads(h["snapshot"], {}),
            }
    if r["note_id"]:
        n = conn.execute("SELECT title FROM notes WHERE id=?", (r["note_id"],)).fetchone()
        if n:
            d["note"] = {"id": r["note_id"], "title": n["title"]}
    return d


def parse_cloze(front: str) -> tuple[str, list[list[int]]]:
    text = ""
    blanks: list[list[int]] = []
    i = 0
    n = len(front)
    while i < n:
        if front.startswith("{{", i):
            j = front.find("}}", i + 2)
            if j != -1:
                content = front[i + 2:j]
                if content:
                    start = len(text)
                    text += content
                    blanks.append([start, len(text)])
                i = j + 2
                continue
        text += front[i]
        i += 1
    return text, blanks


def _parse_prompt(data: dict) -> dict:
    if isinstance(data.get("prompt"), dict):
        return data["prompt"]
    if data.get("front") is not None and str(data.get("front")).strip():
        front = str(data["front"])
        text, blanks = parse_cloze(front)
        if len(text) > MAX_CARD_TEXT:
            raise ValueError(f"卡片正面最多 {MAX_CARD_TEXT} 字")
        if len(blanks) < 1:
            raise ValueError("挖空卡正面至少需要一处 {{挖空}}（1–16 处）")
        if len(blanks) > MAX_BLANKS:
            raise ValueError(f"挖空最多 {MAX_BLANKS} 处")
        return {"kind": "blanks", "text": text, "blanks": blanks}
    if data.get("question") is not None and str(data.get("question")).strip():
        q = str(data["question"]).strip()
        if len(q) > MAX_QUESTION:
            raise ValueError(f"提问卡问题最多 {MAX_QUESTION} 字")
        return {"kind": "question", "question": q}
    return {"kind": "source"}


def create_card(username: str, data: dict) -> dict:
    prompt = _parse_prompt(data)
    back = str(data.get("back") or "")
    if len(back) > MAX_CARD_TEXT:
        raise ValueError(f"卡片背面最多 {MAX_CARD_TEXT} 字")
    highlight_id = str(data.get("highlight_id") or data.get("highlightId") or "")
    note_id = str(data.get("note_id") or data.get("noteId") or "")
    if prompt["kind"] == "question" and not highlight_id and not back.strip():
        raise ValueError("没有划线时，提问卡需填写背面答案")
    if highlight_id:
        with get_db() as conn:
            if not conn.execute("SELECT 1 FROM highlights WHERE id=? AND username=?", (highlight_id, username)).fetchone():
                highlight_id = ""
    cid = data.get("id") or ("card_" + new_id())
    now = now_ms()
    tags_in = data.get("tags") or []
    if isinstance(tags_in, list) and tags_in and isinstance(tags_in[0], str) and not tags_in[0].startswith("tag_"):
        tags_in = ensure_tags(username, tags_in)
    tags = tags_in[:MAX_TAGS_PER_ITEM]
    author = str(data.get("author") or "ai")
    with get_db() as conn:
        conn.execute(
            """INSERT INTO cards(id, username, note_id, highlight_id, prompt, back, asked, origin, author, tier, reviews,
                mastered, left, due_day, skipped_day, tags, decks, rev, created_at, updated_at)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                cid, username, note_id, highlight_id, json.dumps(prompt, ensure_ascii=False), back,
                str(data.get("asked") or ""), json.dumps(data.get("origin") or {}, ensure_ascii=False),
                author, 0, 0, 0, 0, add_days(today_str(), 1), "", json.dumps(tags), "[]", 1, now, now,
            ),
        )
        row = conn.execute("SELECT * FROM cards WHERE id=?", (cid,)).fetchone()
        return _card_row(conn, row)


def get_card(username: str, card_id: str) -> dict | None:
    with get_db() as conn:
        r = conn.execute("SELECT * FROM cards WHERE id=? AND username=?", (card_id, username)).fetchone()
        return _card_row(conn, r) if r else None


def list_cards(username: str, *, query: str = "", state: str = "all", author: str = "", chat_id: str = "",
               tags: list[str] | None = None, deck: str = "", limit: int = 200) -> list[dict]:
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM cards WHERE username=? ORDER BY created_at DESC", (username,)).fetchall()
        out: list[dict] = []
        q = (query or "").strip().lower()
        for r in rows:
            d = _card_row(conn, r)
            if state == "memory" and (d["left"] or d["mastered"]):
                continue
            if state == "mastered" and not d["mastered"]:
                continue
            if state == "left" and not d["left"]:
                continue
            if author:
                if author == "ai" and d["author"] not in ("ai", "model", "rule"):
                    continue
                if author == "student" and d["author"] != "student":
                    continue
                if author == "auto" and d["author"] != "rule":
                    continue
            if q:
                hay = json.dumps(d["prompt"], ensure_ascii=False) + " " + d["back"]
                if d.get("highlight"):
                    hay += " " + d["highlight"]["text"]
                if q not in hay.lower():
                    continue
            if chat_id:
                hl = d.get("highlight") or {}
                og = d.get("origin") or {}
                if hl.get("chatId") != chat_id and og.get("chatId") != chat_id:
                    continue
            if tags:
                if not all(t in d["tags"] for t in tags):
                    continue
            if deck:
                dk = conn.execute("SELECT * FROM decks WHERE id=? AND username=?", (deck, username)).fetchone()
                if dk:
                    dk_tags = json_loads(dk["tags"], [])
                    in_deck = deck in d["decks"] or any(t in dk_tags for t in d["tags"])
                    if not in_deck:
                        continue
            out.append(d)
            if len(out) >= limit:
                break
        return out


def update_card(username: str, card_id: str, patch: dict) -> dict:
    with get_db() as conn:
        r = conn.execute("SELECT * FROM cards WHERE id=? AND username=?", (card_id, username)).fetchone()
        if not r:
            raise ValueError("卡片不存在")
        expect_rev = patch.get("rev")
        if expect_rev is not None and int(expect_rev) != r["rev"]:
            out = _card_row(conn, r)
            out["conflict"] = True
            return out
        sets: list[str] = []
        vals: list[Any] = []
        if "front" in patch and patch["front"] is not None:
            prompt = _parse_prompt({"front": patch["front"]})
            sets.append("prompt=?")
            vals.append(json.dumps(prompt, ensure_ascii=False))
        elif "question" in patch and patch["question"] is not None:
            prompt = _parse_prompt({"question": patch["question"]})
            sets.append("prompt=?")
            vals.append(json.dumps(prompt, ensure_ascii=False))
        if "prompt" in patch and isinstance(patch["prompt"], dict):
            sets.append("prompt=?")
            vals.append(json.dumps(patch["prompt"], ensure_ascii=False))
        if "back" in patch and patch["back"] is not None:
            back = str(patch["back"])
            if len(back) > MAX_CARD_TEXT:
                raise ValueError(f"卡片背面最多 {MAX_CARD_TEXT} 字")
            sets.append("back=?")
            vals.append(back)
        if "tags" in patch and patch["tags"] is not None:
            tags_in = patch["tags"]
            if isinstance(tags_in, list) and tags_in and isinstance(tags_in[0], str) and not tags_in[0].startswith("tag_"):
                tags_in = ensure_tags(username, tags_in)
            sets.append("tags=?")
            vals.append(json.dumps(tags_in[:MAX_TAGS_PER_ITEM]))
        if "decks" in patch and patch["decks"] is not None:
            sets.append("decks=?")
            vals.append(json.dumps(patch["decks"][:50]))
        if "mastered" in patch:
            sets.append("mastered=?")
            vals.append(1 if patch["mastered"] else 0)
        if "left" in patch:
            sets.append("left=?")
            vals.append(1 if patch["left"] else 0)
            sets.append("left_at=?")
            vals.append(now_ms() if patch["left"] else None)
        sets.append("author=?")
        vals.append("student" if (patch.get("front") is not None or patch.get("back") is not None or patch.get("question") is not None or patch.get("user_edit")) else r["author"])
        sets.append("rev=rev+1")
        sets.append("updated_at=?")
        vals.append(now_ms())
        vals.extend([card_id, username])
        conn.execute(f"UPDATE cards SET {', '.join(sets)} WHERE id=? AND username=?", vals)
        row = conn.execute("SELECT * FROM cards WHERE id=?", (card_id,)).fetchone()
        return _card_row(conn, row)


def delete_card(username: str, card_id: str, hard: bool = False) -> None:
    with get_db() as conn:
        r = conn.execute("SELECT * FROM cards WHERE id=? AND username=?", (card_id, username)).fetchone()
        if not r:
            raise ValueError("卡片不存在")
        if hard:
            conn.execute("DELETE FROM cards WHERE id=?", (card_id,))
        else:
            conn.execute("UPDATE cards SET left=1, left_at=?, updated_at=? WHERE id=?", (now_ms(), now_ms(), card_id))


# ---------------------------------------------------------------------------
# review scheduling
# ---------------------------------------------------------------------------

def _project(tier: int, grade: int) -> tuple[int, bool]:
    """Return (new_tier, mastered) for a grade 1..4 from current tier."""
    if grade <= 1:
        return 0, False
    if grade == 2:
        return max(tier, 0), False
    if grade == 3:
        nt = tier + 1
    else:
        nt = tier + 2
    if nt >= len(TIER_DAYS_FULL):
        return len(TIER_DAYS_FULL), True
    return nt, False


def card_projections(tier: int) -> list[dict]:
    out = []
    for g in (1, 2, 3, 4):
        nt, mastered = _project(tier, g)
        out.append({"grade": g, "days": None if mastered else TIER_DAYS_FULL[nt], "mastered": mastered})
    return out


def review_queue(username: str, deck: str = "", tag: str = "", shuffle: bool = False) -> dict:
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM cards WHERE username=? AND left=0 AND mastered=0 AND due_day<>'' AND due_day<=? ORDER BY due_day, created_at",
            (username, today_str()),
        ).fetchall()
        cards = []
        deck_tags: list[str] = []
        if deck:
            dk = conn.execute("SELECT * FROM decks WHERE id=? AND username=?", (deck, username)).fetchone()
            if dk:
                deck_tags = json_loads(dk["tags"], [])
        for r in rows:
            d = _card_row(conn, r)
            if deck:
                in_deck = deck in d["decks"] or any(t in deck_tags for t in d["tags"])
                if not in_deck:
                    continue
            if tag and tag not in d["tags"]:
                continue
            d["intervals"] = card_projections(d["tier"])
            cards.append(d)
        if shuffle:
            import random

            random.shuffle(cards)
        tomorrow = conn.execute(
            "SELECT COUNT(*) c FROM cards WHERE username=? AND left=0 AND mastered=0 AND due_day=?",
            (username, add_days(today_str(), 1)),
        ).fetchone()["c"]
        return {"day": today_str(), "cards": cards, "tomorrow": tomorrow}


def grade_card(username: str, card_id: str, grade: int, day: str | None = None) -> dict:
    grade = int(grade)
    if grade not in (1, 2, 3, 4):
        raise ValueError("grade 需为 1–4（忘了/模糊/记得/很熟）")
    today = today_str()
    if day and day != today:
        return {"stale": "已切换至今日复习"}
    with get_db() as conn:
        r = conn.execute("SELECT * FROM cards WHERE id=? AND username=?", (card_id, username)).fetchone()
        if not r:
            raise ValueError("卡片不存在")
        if r["left"]:
            return {"stale": "这张卡已移出记忆"}
        tier = r["tier"]
        nt, mastered = _project(tier, grade)
        if mastered:
            new_due = ""
            days = None
        else:
            days = TIER_DAYS_FULL[nt]
            new_due = add_days(today, days)
        cur = conn.execute(
            "INSERT INTO reviews(card_id, username, grade, prev_tier, prev_due, day, created_at) VALUES(?,?,?,?,?,?,?)",
            (card_id, username, grade, tier, r["due_day"], today, now_ms()),
        )
        conn.execute(
            "UPDATE cards SET tier=?, reviews=reviews+1, mastered=?, due_day=?, updated_at=? WHERE id=?",
            (nt, 1 if mastered else 0, new_due, now_ms(), card_id),
        )
        return {"reviewId": cur.lastrowid, "mastered": mastered, "days": days, "tier": nt, "dueDay": new_due}


def undo_rating(username: str, review_id: int) -> dict:
    with get_db() as conn:
        r = conn.execute("SELECT * FROM reviews WHERE id=? AND username=?", (review_id, username)).fetchone()
        if not r:
            raise ValueError("没有可撤销的复习记录")
        conn.execute(
            "UPDATE cards SET tier=?, due_day=?, mastered=0, reviews=MAX(reviews-1, 0), updated_at=? WHERE id=?",
            (r["prev_tier"], r["prev_due"], now_ms(), r["card_id"]),
        )
        conn.execute("DELETE FROM reviews WHERE id=?", (review_id,))
        card = conn.execute("SELECT * FROM cards WHERE id=?", (r["card_id"],)).fetchone()
        return _card_row(conn, card)


def skip_card(username: str, card_id: str) -> dict:
    with get_db() as conn:
        conn.execute("UPDATE cards SET due_day=?, skipped_day=?, updated_at=? WHERE id=? AND username=?",
                     (add_days(today_str(), 1), today_str(), now_ms(), card_id, username))
        return {"ok": True}


def set_mastered(username: str, card_id: str, mastered: bool) -> dict:
    with get_db() as conn:
        r = conn.execute("SELECT * FROM cards WHERE id=? AND username=?", (card_id, username)).fetchone()
        if not r:
            raise ValueError("卡片不存在")
        if mastered:
            conn.execute("UPDATE cards SET mastered=1, due_day='', updated_at=? WHERE id=?", (now_ms(), card_id))
        else:
            conn.execute("UPDATE cards SET mastered=0, due_day=?, updated_at=? WHERE id=?", (add_days(today_str(), 1), now_ms(), card_id))
        row = conn.execute("SELECT * FROM cards WHERE id=?", (card_id,)).fetchone()
        return _card_row(conn, row)


# ---------------------------------------------------------------------------
# decks
# ---------------------------------------------------------------------------

def list_decks(username: str) -> list[dict]:
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM decks WHERE username=? ORDER BY created_at", (username,)).fetchall()
        today = today_str()
        out = []
        for r in rows:
            d = {"id": r["id"], "title": r["title"], "tags": json_loads(r["tags"], []), "createdAt": r["created_at"], "due": 0, "count": 0}
            cards = conn.execute("SELECT * FROM cards WHERE username=? AND left=0", (username,)).fetchall()
            for c in cards:
                cd = _card_row(conn, c)
                if r["id"] in cd["decks"] or any(t in d["tags"] for t in cd["tags"]):
                    d["count"] += 1
                    if not cd["mastered"] and cd["dueDay"] and cd["dueDay"] <= today:
                        d["due"] += 1
            out.append(d)
        return out


def save_deck(username: str, data: dict) -> dict:
    title = str(data.get("title") or "").strip()[:30]
    if not title:
        raise ValueError("卡组名称不能为空（最多 30 字）")
    tags_in = data.get("tags") or []
    if isinstance(tags_in, list) and tags_in and isinstance(tags_in[0], str) and not tags_in[0].startswith("tag_"):
        tags_in = ensure_tags(username, tags_in)
    tags = tags_in[:MAX_TAGS_PER_ITEM]
    now = now_ms()
    with get_db() as conn:
        did = data.get("id")
        if did:
            row = conn.execute("SELECT * FROM decks WHERE id=? AND username=?", (did, username)).fetchone()
            if not row:
                raise ValueError("卡组不存在")
            conn.execute("UPDATE decks SET title=?, tags=? WHERE id=?", (title, json.dumps(tags), did))
        else:
            count = conn.execute("SELECT COUNT(*) c FROM decks WHERE username=?", (username,)).fetchone()["c"]
            if count >= 50:
                raise ValueError("最多创建 50 个卡组")
            did = "deck_" + new_id()
            conn.execute("INSERT INTO decks(id, username, title, tags, created_at) VALUES(?,?,?,?,?)",
                         (did, username, title, json.dumps(tags), now))
        if data.get("cardIds"):
            for cid in data["cardIds"][:500]:
                c = conn.execute("SELECT * FROM cards WHERE id=? AND username=?", (cid, username)).fetchone()
                if c:
                    decks = json_loads(c["decks"], [])
                    if did not in decks:
                        decks.append(did)
                        conn.execute("UPDATE cards SET decks=? WHERE id=?", (json.dumps(decks), cid))
        row = conn.execute("SELECT * FROM decks WHERE id=?", (did,)).fetchone()
        return {"id": row["id"], "title": row["title"], "tags": json_loads(row["tags"], [])}


def delete_deck(username: str, deck_id: str) -> None:
    with get_db() as conn:
        conn.execute("DELETE FROM decks WHERE id=? AND username=?", (deck_id, username))
        rows = conn.execute("SELECT id, decks FROM cards WHERE username=?", (username,)).fetchall()
        for r in rows:
            decks = json_loads(r["decks"], [])
            if deck_id in decks:
                decks = [d for d in decks if d != deck_id]
                conn.execute("UPDATE cards SET decks=? WHERE id=?", (json.dumps(decks), r["id"]))


def pick_deck_cards(username: str, deck_id: str, card_ids: list[str], add: bool) -> None:
    with get_db() as conn:
        for cid in card_ids:
            c = conn.execute("SELECT * FROM cards WHERE id=? AND username=?", (cid, username)).fetchone()
            if not c:
                continue
            decks = json_loads(c["decks"], [])
            if add and deck_id not in decks:
                decks.append(deck_id)
            if not add and deck_id in decks:
                decks = [d for d in decks if d != deck_id]
            conn.execute("UPDATE cards SET decks=? WHERE id=?", (json.dumps(decks), cid))


# ---------------------------------------------------------------------------
# summary
# ---------------------------------------------------------------------------

def memory_summary(username: str) -> dict:
    today = today_str()
    with get_db() as conn:
        due = conn.execute(
            "SELECT COUNT(*) c FROM cards WHERE username=? AND left=0 AND mastered=0 AND due_day<>'' AND due_day<=?",
            (username, today),
        ).fetchone()["c"]
        total = conn.execute("SELECT COUNT(*) c FROM cards WHERE username=? AND left=0", (username,)).fetchone()["c"]
        hl = conn.execute("SELECT COUNT(*) c FROM highlights WHERE username=?", (username,)).fetchone()["c"]
        notes = conn.execute("SELECT COUNT(*) c FROM notes WHERE username=? AND deleted_at IS NULL", (username,)).fetchone()["c"]
    return {"due": due, "total": total, "highlights": hl, "notes": notes, "day": today}
