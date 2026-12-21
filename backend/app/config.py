from pathlib import Path
import os

BASE_DIR = Path(__file__).resolve().parent.parent          # backend/
DATA_DIR = Path(os.environ.get("XZ_DATA_DIR", BASE_DIR / "data"))
WORKSPACE_DIR = DATA_DIR / "workspaces"
DB_PATH = DATA_DIR / "app.db"
SKILLS_DIR = BASE_DIR / "skills"
FRONTEND_DIST = BASE_DIR.parent / "frontend" / "dist"

MICRO = 1_000_000  # 1 元 = 1,000,000 micro-yuan

EFFORTS = ["off", "low", "medium", "high", "xhigh", "max"]
EFFORT_LABELS = {"off": "关闭", "low": "低", "medium": "中", "high": "高", "xhigh": "很高", "max": "最高"}
INTENTS = {
    "pigai": "提交续写批改",
    "luru": "录入新题",
    "explain": "讲一道题",
    "distill": "整理课堂笔记",
    "check": "核对作业",
    "exam": "整卷精讲",
}
INTENT_PLACEHOLDERS = {
    "pigai": "粘贴写好的两段续写，或拍照上传手写稿",
    "luru": "拍照上传新题，可同时提交续写稿",
    "explain": "拍照上传或输入题目",
    "distill": "上传讲义或笔记照片，支持多张",
    "check": "上传作业照片（可多张），可注明重点讲解的题号",
    "exam": "上传整张试卷的照片或 PDF，可附答案和订正",
}

SESSION_COOKIE = "xz_session"
SESSION_DAYS = 30

MAX_UPLOAD_FILES = 20
MAX_UPLOAD_BYTES = 30 * 1024 * 1024
ALLOWED_UPLOAD_MIME = {
    "image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp", "image/avif",
    "application/pdf", "text/plain", "text/markdown", "text/x-markdown",
}
ALLOWED_UPLOAD_EXT = {
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "svg",
    "pdf", "txt", "md", "markdown", "csv", "json", "tex", "html",
}

IMAGE_EXTS = {"png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "svg"}

DEFAULT_ADMIN_USERNAME = "admin"
DEFAULT_ADMIN_PASSWORD = os.environ.get("XZ_ADMIN_PASSWORD", "admin123456")

APP_NAME = "TF AI"
DEFAULT_BRAND = "TF AI"
