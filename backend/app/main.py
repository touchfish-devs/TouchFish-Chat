from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import config
from .db import init_db
from .deps import ApiError, api_error_handler
from .routers import admin, auth, billing, captcha, chats, files, memory_api, shares, tf_auth

app = FastAPI(title="TF AI API", version="1.0.0")
app.add_exception_handler(ApiError, api_error_handler)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(captcha.router)
app.include_router(chats.router)
app.include_router(files.router)
app.include_router(billing.router)
app.include_router(memory_api.router)
app.include_router(shares.router)
app.include_router(tf_auth.router)
app.include_router(admin.router)


@app.on_event("startup")
async def _startup() -> None:
    init_db()


@app.get("/api/health")
async def health():
    return {"ok": True}


def _dist() -> "Path":
    return config.FRONTEND_DIST


try:
    from pathlib import Path  # noqa: F401
except Exception:  # pragma: no cover
    Path = None  # type: ignore


@app.get("/{full_path:path}")
async def spa(full_path: str):
    if full_path.startswith("api/") or full_path.startswith("auth/"):
        return JSONResponse({"error": "找不到该内容"}, status_code=404)
    dist = config.FRONTEND_DIST
    if dist.is_dir():
        if full_path:
            try:
                candidate = (dist / full_path).resolve()
                if (dist.resolve() in candidate.parents or candidate == dist.resolve()) and candidate.is_file():
                    return FileResponse(str(candidate))
            except Exception:
                pass
        index = dist / "index.html"
        if index.is_file():
            return FileResponse(str(index), media_type="text/html")
    return HTMLResponse(
        "<!doctype html><meta charset='utf-8'><title>TF AI</title>"
        "<body style='font-family:system-ui;padding:40px'><h2>前端未构建</h2>"
        "<p>请在 frontend 目录运行 <code>npm install && npm run build</code>，或使用 <code>npm run dev</code> 开发模式（代理到本后端）!</p></body>"
    )
