import mimetypes
import os
import re
import posixpath
from pathlib import Path
from typing import Optional

from . import config

_ext_mime = {
    "md": "text/markdown",
    "markdown": "text/markdown",
    "svg": "image/svg+xml",
    "webp": "image/webp",
    "avif": "image/avif",
    "json": "application/json",
    "csv": "text/csv",
    "tex": "text/plain",
    "js": "text/javascript",
    "ts": "text/plain",
    "py": "text/plain",
    "html": "text/html",
    "zip": "application/zip",
    "pdf": "application/pdf",
}


def user_root(username: str) -> Path:
    root = config.WORKSPACE_DIR / username
    root.mkdir(parents=True, exist_ok=True)
    return root


def normalize_rel(path: str) -> str:
    """Normalize a workspace-relative POSIX path. Raises ValueError on escape."""
    p = (path or "").replace("\\", "/")
    if p.startswith("workspace:/"):
        p = p[len("workspace:/"):]
    p = p.strip()
    while p.startswith("/"):
        p = p[1:]
    parts: list[str] = []
    for seg in p.split("/"):
        if seg in ("", "."):
            continue
        if seg == "..":
            if not parts:
                raise ValueError("路径越界")
            parts.pop()
        else:
            parts.append(seg)
    return "/".join(parts)


def abs_path(username: str, rel: str) -> Path:
    rel_n = normalize_rel(rel)
    root = user_root(username)
    full = (root / rel_n).resolve() if rel_n else root.resolve()
    root_res = root.resolve()
    if full != root_res and root_res not in full.parents:
        raise ValueError("路径越界")
    return full


def rel_of(username: str, full: Path) -> str:
    root = user_root(username).resolve()
    try:
        return full.resolve().relative_to(root).as_posix()
    except Exception:
        return full.name


def guess_mime(filename: str) -> str:
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext in _ext_mime:
        return _ext_mime[ext]
    mime, _ = mimetypes.guess_type(filename)
    return mime or "application/octet-stream"


def file_exists(username: str, rel: str) -> bool:
    try:
        return abs_path(username, rel).is_file()
    except Exception:
        return False


def safe_upload_name(filename: str) -> str:
    base = posixpath.basename((filename or "file").replace("\\", "/")).strip()
    base = re.sub(r"[\\/:*?\"<>|\x00-\x1f]", "_", base) or "file"
    if len(base) > 120:
        stem, dot, ext = base.rpartition(".")
        base = (stem[: 110] + dot + ext[: 10]) if dot else base[:120]
    return base


def unique_upload_rel(filename: str) -> str:
    from .security import new_id

    name = safe_upload_name(filename)
    return f"uploads/{new_id()[:8]}-{name}"


def file_size(username: str, rel: str) -> int:
    try:
        return abs_path(username, rel).stat().st_size
    except Exception:
        return 0


def url_for_rel(rel: str, download: bool = False) -> str:
    from urllib.parse import quote

    u = f"/api/files/raw?path={quote(rel)}"
    if download:
        u += "&download=1"
    return u


def list_dir(username: str, rel: str = "") -> list[dict]:
    root = user_root(username)
    base = abs_path(username, rel)
    entries: list[dict] = []
    if not base.exists():
        return entries
    if base.is_file():
        st = base.stat()
        return [{"type": "file", "path": rel_of(username, base), "size": st.st_size, "updatedAt": int(st.st_mtime * 1000), "mimeType": guess_mime(base.name)}]
    for child in sorted(base.iterdir(), key=lambda p: (p.is_file(), p.name.lower())):
        if child.name.startswith("."):
            continue
        try:
            st = child.stat()
            entries.append({
                "type": "dir" if child.is_dir() else "file",
                "path": rel_of(username, child),
                "size": 0 if child.is_dir() else st.st_size,
                "updatedAt": int(st.st_mtime * 1000),
                "mimeType": None if child.is_dir() else guess_mime(child.name),
            })
        except OSError:
            continue
    return entries


def read_text_file(username: str, rel: str, limit_bytes: int = 5_000_000) -> str:
    p = abs_path(username, rel)
    raw = p.read_bytes()[:limit_bytes]
    for enc in ("utf-8", "utf-8-sig", "gb18030", "latin-1"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", "replace")


def write_text_file(username: str, rel: str, content: str, append: bool = False) -> Path:
    p = abs_path(username, rel)
    p.parent.mkdir(parents=True, exist_ok=True)
    mode = "a" if append else "w"
    with open(p, mode, encoding="utf-8", newline="") as f:
        f.write(content)
    return p
