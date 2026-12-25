import shutil
from pathlib import Path

from fastapi import APIRouter, File, Form, Request, UploadFile
from fastapi.responses import FileResponse, Response

from .. import config, workspace as ws
from ..db import get_db, json_loads, now_ms
from ..deps import ApiError, get_current_user, try_get_current_user
from ..security import new_id, today_str
from ..services import chats_service as cs

router = APIRouter()

# 未登录访问分享文件时，每个 IP 每天最多下载这么多字节
SHARE_ANON_DAILY_BYTES = 10 * 1024 * 1024


def _client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for") or ""
    if fwd:
        first = fwd.split(",")[0].strip()
        if first:
            return first
    return request.client.host if request.client else "unknown"


@router.post("/api/upload")
async def upload_file(request: Request, file: UploadFile = File(...), chatId: str = Form(default=""), projectId: str = Form(default="")):
    user = get_current_user(request)
    filename = file.filename or "file"
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    ctype = (file.content_type or "").lower()
    if ext not in config.ALLOWED_UPLOAD_EXT and ctype not in config.ALLOWED_UPLOAD_MIME:
        raise ApiError(415, "格式不支持，可用图片、PDF、TXT 或 Markdown")
    data = await file.read()
    if len(data) > config.MAX_UPLOAD_BYTES:
        raise ApiError(413, f"「{filename}」超过 30 MB")
    if not data:
        raise ApiError(400, "文件为空")
    safe = ws.safe_upload_name(filename)
    if projectId:
        with get_db() as conn:
            g = conn.execute("SELECT id FROM groups WHERE id=? AND username=?", (projectId, user["username"])).fetchone()
        if not g:
            projectId = ""
    if projectId:
        rel = f"projects/{projectId}/{new_id()[:6]}-{safe}"
    else:
        rel = ws.unique_upload_rel(filename)
    p = ws.abs_path(user["username"], rel)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(data)
    return {
        "url": ws.url_for_rel(rel),
        "path": rel,
        "filename": filename,
        "mediaType": ctype or ws.guess_mime(filename),
        "size": len(data),
    }


@router.get("/api/files")
async def list_files(request: Request, dir: str = "", recursive: int = 0):
    user = get_current_user(request)
    rel = ws.normalize_rel(dir)
    p = ws.abs_path(user["username"], rel)
    if not p.exists():
        return []
    if recursive:
        out = []
        for f in sorted(p.rglob("*")):
            if not f.is_file():
                continue
            r = ws.rel_of(user["username"], f)
            if any(seg.startswith(".") for seg in r.split("/")):
                continue
            st = f.stat()
            out.append({"type": "file", "path": r, "size": st.st_size, "updatedAt": int(st.st_mtime * 1000), "mimeType": ws.guess_mime(f.name)})
        return out
    return ws.list_dir(user["username"], rel)


@router.get("/api/files/raw")
async def raw_file(request: Request, path: str = "", download: int = 0, share: str = ""):
    viewer = None
    owner = None
    if share:
        # shared conversation snapshots may be viewed anonymously; only files referenced by the share are exposed
        with get_db() as conn:
            srow = conn.execute("SELECT * FROM chat_shares WHERE id=? AND revoked=0", (share,)).fetchone()
        if not srow:
            raise ApiError(404, "分享链接不存在或已撤销")
        exp = srow["expires_at"] if "expires_at" in srow.keys() else None
        if exp is not None and exp <= now_ms():
            raise ApiError(404, "分享链接已过期")
        try:
            rel_shared = ws.normalize_rel(path)
        except ValueError:
            raise ApiError(400, "路径不合法")
        if rel_shared not in set(json_loads(srow["files"], [])):
            raise ApiError(403, "该文件不在此分享中")
        owner = srow["username"]
        viewer = try_get_current_user(request)
    else:
        viewer = get_current_user(request)
        owner = viewer["username"]
    try:
        p = ws.abs_path(owner, path)
    except ValueError:
        raise ApiError(400, "路径不合法")
    if not p.is_file():
        raise ApiError(404, "文件不存在")
    if share and viewer is None:
        size = p.stat().st_size
        day = today_str()
        ip = _client_ip(request)
        with get_db() as conn:
            used_row = conn.execute("SELECT bytes FROM share_downloads WHERE ip=? AND day=?", (ip, day)).fetchone()
            used = used_row["bytes"] if used_row else 0
            if used + size > SHARE_ANON_DAILY_BYTES:
                raise ApiError(429, "未登录时，每天最多下载 10 MB 分享文件，请登录后下载")
            conn.execute(
                "INSERT INTO share_downloads(ip, day, bytes, updated_at) VALUES(?,?,?,?) "
                "ON CONFLICT(ip, day) DO UPDATE SET bytes=bytes+excluded.bytes, updated_at=excluded.updated_at",
                (ip, day, size, now_ms()),
            )
    mime = ws.guess_mime(p.name)
    if mime.startswith("text/") or mime in ("application/json", "application/javascript"):
        mime = mime + "; charset=utf-8"
    headers = {}
    if download:
        from urllib.parse import quote

        headers["Content-Disposition"] = f"attachment; filename*=UTF-8''{quote(p.name)}"
    if p.suffix.lower() in (".html", ".htm", ".svg"):
        headers["Content-Security-Policy"] = "sandbox"
    return FileResponse(str(p), media_type=ws.guess_mime(p.name), headers=headers)


@router.get("/api/files/sheet")
async def sheet_file(request: Request, path: str = ""):
    user = get_current_user(request)
    p = ws.abs_path(user["username"], path)
    if not p.is_file():
        raise ApiError(404, "文件不存在")
    text = ws.read_text_file(user["username"], path, 500_000)
    return Response(text, media_type="text/plain; charset=utf-8")


@router.delete("/api/files")
async def delete_file(request: Request, path: str = ""):
    user = get_current_user(request)
    rel = ws.normalize_rel(path)
    if not rel:
        raise ApiError(400, "不能删除根目录")
    p = ws.abs_path(user["username"], rel)
    if not p.exists():
        raise ApiError(404, "文件不存在")
    if p.is_dir():
        shutil.rmtree(p)
    else:
        p.unlink()
    return {"ok": True}


@router.post("/api/files/missing")
async def missing_files(request: Request):
    user = get_current_user(request)
    body = await request.json()
    paths = body.get("paths") or []
    return {"missing": [p for p in paths if not ws.file_exists(user["username"], str(p))]}


@router.get("/api/files/cleanup")
async def cleanup_info(request: Request):
    user = get_current_user(request)
    with get_db() as conn:
        chats = conn.execute("SELECT id, title, updated_at, done_at FROM chats WHERE username=? ORDER BY updated_at DESC", (user["username"],)).fetchall()
    used = 0
    files = []
    root = ws.user_root(user["username"])
    for f in root.rglob("*"):
        if f.is_file():
            st = f.stat()
            used += st.st_size
            files.append({"path": ws.rel_of(user["username"], f), "size": st.st_size, "updatedAt": int(st.st_mtime * 1000)})
    groups = [{"title": "全部文件", "files": sorted(files, key=lambda x: -x["size"])[:300]}]
    return {"used": used, "limit": 200 * 1024 * 1024, "groups": groups}


@router.post("/api/export")
async def export_file(request: Request):
    user = get_current_user(request)
    body = await request.json()
    rel = ws.normalize_rel(str(body.get("path") or ""))
    fmt = str(body.get("format") or "pdf").lower()
    if not ws.file_exists(user["username"], rel):
        raise ApiError(404, "文件不存在")
    if fmt not in ("pdf", "zip"):
        raise ApiError(400, "format 只支持 pdf 或 zip")
    from ..tools.doc_tools import _export_pdf, _norm_layout

    stem = ws.safe_upload_name(rel.rsplit("/", 1)[-1]).rsplit(".", 1)[0] or "document"
    if fmt == "pdf":
        out_rel = f"output/exports/{stem}.pdf"
        try:
            info = _export_pdf(user["username"], rel, _norm_layout(body.get("layout")), out_rel)
        except Exception as e:  # noqa: BLE001
            raise ApiError(500, f"导出失败：{e}")
        return {"path": out_rel, "pages": info["pages"]}
    import zipfile

    out_rel = f"output/exports/{stem}.zip"
    out_path = ws.abs_path(user["username"], out_rel)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED) as zf:
        text = ws.read_text_file(user["username"], rel)
        zf.writestr(stem + ".md", text)
        import re

        base_dir = rel.rsplit("/", 1)[0] if "/" in rel else ""
        for m in re.finditer(r"!\[[^\]]*\]\(([^)\s]+)", text):
            target = m.group(1)
            ref = target.lstrip("/") if not target.startswith("workspace:/") else target[len("workspace:/"):]
            if not target.startswith("/") and not target.startswith("workspace:/"):
                ref = (base_dir + "/" + target) if base_dir else target
            try:
                p = ws.abs_path(user["username"], ref)
                if p.is_file():
                    zf.write(p, ref)
            except Exception:
                continue
    return {"path": out_rel}


@router.post("/api/attach")
async def attach_to_project(request: Request):
    user = get_current_user(request)
    body = await request.json()
    rel = ws.normalize_rel(str(body.get("path") or ""))
    project_id = str(body.get("chatId") or body.get("projectId") or "")
    with get_db() as conn:
        g = conn.execute("SELECT id FROM groups WHERE id=? AND username=?", (project_id, user["username"])).fetchone()
    if not g:
        raise ApiError(404, "找不到项目")
    src = ws.abs_path(user["username"], rel)
    if not src.is_file():
        raise ApiError(404, "文件不存在")
    dst_rel = f"projects/{project_id}/{ws.safe_upload_name(src.name)}"
    dst = ws.abs_path(user["username"], dst_rel)
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dst)
    return {"path": dst_rel}


@router.post("/api/project/save")
async def project_save(request: Request):
    return await attach_to_project(request)
