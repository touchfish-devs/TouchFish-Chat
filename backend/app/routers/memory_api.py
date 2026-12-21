from fastapi import APIRouter, Request

from ..db import get_db
from ..deps import ApiError, get_current_user
from ..services import memory_service as ms

router = APIRouter()


def _wrap(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except ValueError as e:
        raise ApiError(400, str(e))


# ---- tags ----

@router.get("/api/tags")
async def tags_list(request: Request):
    user = get_current_user(request)
    return ms.list_tags(user["username"])


@router.post("/api/tags")
async def tags_create(request: Request):
    user = get_current_user(request)
    body = await request.json()
    return _wrap(ms.create_tag, user["username"], str(body.get("title") or ""))


@router.patch("/api/tags/{tag_id}")
async def tags_rename(tag_id: str, request: Request):
    user = get_current_user(request)
    body = await request.json()
    return _wrap(ms.rename_tag, user["username"], tag_id, str(body.get("title") or ""))


@router.delete("/api/tags/{tag_id}")
async def tags_delete(tag_id: str, request: Request):
    user = get_current_user(request)
    ms.remove_tag(user["username"], tag_id)
    return {"ok": True}


# ---- highlights ----

@router.get("/api/highlights")
async def highlights_list(request: Request, query: str = "", chatId: str = "", memory: str = ""):
    user = get_current_user(request)
    return ms.list_highlights(user["username"], query=query, chat_id=chatId, memory=memory)


@router.post("/api/highlights")
async def highlights_create(request: Request):
    user = get_current_user(request)
    body = await request.json()
    data = dict(body)
    if data.get("tags"):
        data["tags"] = ms.ensure_tags(user["username"], data["tags"])
    return _wrap(ms.create_highlight, user["username"], data)


@router.get("/api/highlights/{highlight_id}")
async def highlights_get(highlight_id: str, request: Request):
    user = get_current_user(request)
    h = ms.get_highlight(user["username"], highlight_id)
    if not h:
        raise ApiError(404, "划线不存在")
    return h


@router.patch("/api/highlights/{highlight_id}")
async def highlights_patch(highlight_id: str, request: Request):
    user = get_current_user(request)
    body = await request.json()
    patch = dict(body)
    if patch.get("tags"):
        patch["tags"] = ms.ensure_tags(user["username"], patch["tags"])
    return _wrap(ms.update_highlight, user["username"], highlight_id, patch)


@router.delete("/api/highlights/{highlight_id}")
async def highlights_delete(highlight_id: str, request: Request):
    user = get_current_user(request)
    _wrap(ms.remove_highlight, user["username"], highlight_id)
    return {"ok": True}


@router.post("/api/highlights/{highlight_id}/memory")
async def highlights_add_memory(highlight_id: str, request: Request):
    user = get_current_user(request)
    return _wrap(ms.add_to_memory, user["username"], highlight_id)


@router.delete("/api/highlights/{highlight_id}/memory")
async def highlights_remove_memory(highlight_id: str, request: Request):
    user = get_current_user(request)
    ms.remove_from_memory(user["username"], highlight_id)
    return {"ok": True}


# ---- notes ----

@router.get("/api/notes")
async def notes_list(request: Request, query: str = "", deleted: int = 0):
    user = get_current_user(request)
    return ms.list_notes(user["username"], query=query, deleted=bool(deleted))


@router.post("/api/notes")
async def notes_create(request: Request):
    user = get_current_user(request)
    body = await request.json()
    return _wrap(ms.create_note, user["username"], body)


@router.get("/api/notes/{note_id}")
async def notes_get(note_id: str, request: Request):
    user = get_current_user(request)
    n = ms.get_note(user["username"], note_id)
    if not n:
        raise ApiError(404, "笔记不存在")
    return n


@router.put("/api/notes/{note_id}")
async def notes_update(note_id: str, request: Request):
    user = get_current_user(request)
    body = await request.json()
    return _wrap(ms.update_note, user["username"], note_id, body)


@router.delete("/api/notes/{note_id}")
async def notes_delete(note_id: str, request: Request):
    user = get_current_user(request)
    return _wrap(ms.delete_note, user["username"], note_id)


@router.post("/api/notes/{note_id}/restore")
async def notes_restore(note_id: str, request: Request):
    user = get_current_user(request)
    return _wrap(ms.update_note, user["username"], note_id, {"restore": True})


@router.post("/api/notes/{note_id}/cards")
async def notes_create_card(note_id: str, request: Request):
    user = get_current_user(request)
    body = await request.json()
    data = {
        "note_id": note_id, "back": body.get("back") or "", "front": body.get("front"),
        "question": body.get("question"), "tags": body.get("tags") or None, "author": "student",
    }
    if data["tags"] is None:
        data.pop("tags")
    return _wrap(ms.create_card, user["username"], data)


# ---- cards ----

@router.get("/api/cards")
async def cards_list(request: Request, state: str = "all", author: str = "", query: str = "", chatId: str = "", deck: str = "", tag: str = ""):
    user = get_current_user(request)
    tags = [tag] if tag else None
    return ms.list_cards(user["username"], query=query, state=state, author=author, chat_id=chatId, deck=deck, tags=tags)


@router.post("/api/cards")
async def cards_create(request: Request):
    user = get_current_user(request)
    body = await request.json()
    return _wrap(ms.create_card, user["username"], body)


@router.get("/api/cards/{card_id}")
async def cards_get(card_id: str, request: Request):
    user = get_current_user(request)
    c = ms.get_card(user["username"], card_id)
    if not c:
        raise ApiError(404, "卡片不存在")
    return c


@router.patch("/api/cards/{card_id}")
async def cards_patch(card_id: str, request: Request):
    user = get_current_user(request)
    body = await request.json()
    return _wrap(ms.update_card, user["username"], card_id, body)


@router.delete("/api/cards/{card_id}")
async def cards_delete(card_id: str, request: Request, hard: int = 0):
    user = get_current_user(request)
    _wrap(ms.delete_card, user["username"], card_id, bool(hard))
    return {"ok": True}


@router.post("/api/cards/{card_id}/restore")
async def cards_restore(card_id: str, request: Request):
    user = get_current_user(request)
    return _wrap(ms.update_card, user["username"], card_id, {"left": False})


@router.post("/api/cards/{card_id}/master")
async def cards_master(card_id: str, request: Request):
    user = get_current_user(request)
    body = await request.json()
    return _wrap(ms.set_mastered, user["username"], card_id, bool(body.get("mastered")))


# ---- decks ----

@router.get("/api/decks")
async def decks_list(request: Request):
    user = get_current_user(request)
    return ms.list_decks(user["username"])


@router.post("/api/decks")
async def decks_create(request: Request):
    user = get_current_user(request)
    body = await request.json()
    return _wrap(ms.save_deck, user["username"], body)


@router.patch("/api/decks/{deck_id}")
async def decks_update(deck_id: str, request: Request):
    user = get_current_user(request)
    body = await request.json()
    body["id"] = deck_id
    return _wrap(ms.save_deck, user["username"], body)


@router.delete("/api/decks/{deck_id}")
async def decks_delete(deck_id: str, request: Request):
    user = get_current_user(request)
    ms.delete_deck(user["username"], deck_id)
    return {"ok": True}


@router.post("/api/decks/{deck_id}/cards")
async def decks_pick(deck_id: str, request: Request):
    user = get_current_user(request)
    body = await request.json()
    ms.pick_deck_cards(user["username"], deck_id, body.get("cardIds") or [], bool(body.get("add", True)))
    return {"ok": True}


# ---- review ----

@router.get("/api/review/today")
async def review_today(request: Request, deck: str = "", tag: str = "", shuffle: int = 0):
    user = get_current_user(request)
    return ms.review_queue(user["username"], deck=deck, tag=tag, shuffle=bool(shuffle))


@router.post("/api/review/grade")
async def review_grade(request: Request):
    user = get_current_user(request)
    body = await request.json()
    return _wrap(ms.grade_card, user["username"], str(body.get("cardId") or ""), int(body.get("grade") or 0), body.get("day"))


@router.post("/api/review/undo")
async def review_undo(request: Request):
    user = get_current_user(request)
    body = await request.json()
    return _wrap(ms.undo_rating, user["username"], int(body.get("reviewId") or 0))


@router.post("/api/review/skip")
async def review_skip(request: Request):
    user = get_current_user(request)
    body = await request.json()
    return ms.skip_card(user["username"], str(body.get("cardId") or ""))
