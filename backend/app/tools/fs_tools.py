"""Workspace file tools: read / write / edit / list / find / grep / delete / view_image."""
import glob
import io
import re
from pathlib import Path

from .. import config
from .. import workspace as ws
from ..security import new_id
from .context import ToolContext, ToolError, register

_ALLOWED_EXT_TEXT = {
    "txt", "md", "markdown", "json", "csv", "tex", "html", "js", "ts", "py", "yaml", "yml", "xml", "svg", "css", "log", "jsonl", "sh", "bat", "ini", "toml",
}


def _ext(rel: str) -> str:
    return rel.rsplit(".", 1)[-1].lower() if "." in rel else ""


def _read_pdf(path: Path, offset: int, limit: int) -> str:
    from pypdf import PdfReader

    reader = PdfReader(str(path))
    total = len(reader.pages)
    start = max(1, offset or 1)
    count = max(1, min(limit or 5, 5))
    end = min(total, start + count - 1)
    chunks = [f"PDF 共 {total} 页，读取第 {start}-{end} 页："]
    for i in range(start - 1, end):
        text = reader.pages[i].extract_text() or "（本页没有可提取的文字）"
        chunks.append(f"\n--- 第 {i + 1} 页 ---\n{text.strip()}")
    if end < total:
        chunks.append(f"\n（还有 {total - end} 页，用 offset={end + 1} 继续读取）")
    return "\n".join(chunks)


def _format_lines(text: str, offset: int, limit: int, column: int = 0) -> str:
    lines = text.splitlines()
    total = len(lines)
    start = max(1, offset or 1)
    count = max(1, min(limit or 4000, 4000))
    out: list[str] = []
    used = 0
    shown = 0
    idx = start - 1
    while idx < total and shown < count:
        line_no = idx + 1
        line = lines[idx]
        if len(line) > 2000:
            start_col = max(0, column or 0)
            piece = line[start_col:start_col + 2000]
            out.append(f"{line_no}|{piece}")
            if start_col + 2000 < len(line):
                out.append(f"（第 {line_no} 行过长，用 offset={line_no} column={start_col + 2000} 继续读取）")
                break
        else:
            out.append(f"{line_no}|{line}")
        used += len(line) + 8
        if used > 60000:
            out.append(f"（内容较长，已截断；用 offset={line_no + 1} 继续读取）")
            break
        shown += 1
        idx += 1
    return "\n".join(out)


@register(
    "read",
    "读取工作区文件。支持文本（Markdown、txt、csv、json、代码等，带行号返回）和 PDF（offset 为起始页，每次最多 5 页）。",
    {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "文件路径，如 /uploads/试卷.pdf 或 /docs/讲义.md"},
            "offset": {"type": "integer", "description": "文本为起始行号（从 1 开始），PDF 为起始页"},
            "limit": {"type": "integer", "description": "最多读取的行数（默认 4000，最多 4000）/ PDF 页数（最多 5）"},
            "column": {"type": "integer", "description": "过长的行从第几个字符继续读取"},
        },
        "required": ["path"],
    },
    label=lambda a: f"读取文件：{a.get('path', '')}",
)
def tool_read(ctx: ToolContext, args: dict) -> str:
    rel = str(args.get("path") or "")
    p = ws.abs_path(ctx.username, rel)
    if not p.exists():
        raise ToolError(f"文件不存在：/{ws.normalize_rel(rel)}")
    if p.is_dir():
        listing = ws.list_dir(ctx.username, rel)
        return "这是一个目录，内容：\n" + "\n".join(f"{'[D]' if e['type'] == 'dir' else '[F]'} /{e['path']}" for e in listing[:200])
    ext = _ext(p.name)
    if ext == "pdf":
        return _read_pdf(p, int(args.get("offset") or 1), int(args.get("limit") or 5))
    if ext in config.IMAGE_EXTS:
        raise ToolError("这是图片文件，无法直接按文本读取；请用 view_image 查看局部细节，或直接结合对话中的图片理解。")
    text = ws.read_text_file(ctx.username, rel)
    return _format_lines(text, int(args.get("offset") or 1), int(args.get("limit") or 4000), int(args.get("column") or 0))


@register(
    "write",
    "写入工作区文件：默认覆盖（会清空原内容），append=true 时追加到末尾。会自动创建父目录。写新文件或整篇重写用 write；修改已有长文档的局部优先用 edit，避免误覆盖。",
    {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "文件路径，如 /docs/讲义.md 或 /output/data.json"},
            "content": {"type": "string", "description": "要写入的完整内容"},
            "append": {"type": "boolean", "description": "为 true 时追加而不是覆盖"},
        },
        "required": ["path", "content"],
    },
    label=lambda a: f"写入文件：{a.get('path', '')}",
)
def tool_write(ctx: ToolContext, args: dict) -> str:
    rel = ws.normalize_rel(str(args.get("path") or ""))
    if not rel:
        raise ToolError("缺少文件路径")
    content = str(args.get("content") or "")
    ws.write_text_file(ctx.username, rel, content, bool(args.get("append")))
    n_lines = content.count("\n") + 1 if content else 0
    return f"已{'追加' if args.get('append') else '写入'} /{rel}（{len(content)} 字符，{n_lines} 行）"


@register(
    "edit",
    "精确替换文件中的文本：old_string 必须与文件内容逐字匹配（包括空格和缩进），会替换第一处（或全部，如果 replace_all=true）。",
    {
        "type": "object",
        "properties": {
            "path": {"type": "string"},
            "old_string": {"type": "string", "description": "要被替换的原文（必须完全匹配）"},
            "new_string": {"type": "string", "description": "替换后的新文本"},
            "replace_all": {"type": "boolean"},
        },
        "required": ["path", "old_string", "new_string"],
    },
    label=lambda a: f"修改文件：{a.get('path', '')}",
)
def tool_edit(ctx: ToolContext, args: dict) -> str:
    rel = ws.normalize_rel(str(args.get("path") or ""))
    p = ws.abs_path(ctx.username, rel)
    if not p.is_file():
        raise ToolError(f"文件不存在：/{rel}")
    old = str(args.get("old_string") or "")
    new = str(args.get("new_string") or "")
    if not old:
        raise ToolError("old_string 不能为空")
    text = ws.read_text_file(ctx.username, rel)
    if old not in text:
        raise ToolError("没有找到完全匹配的 old_string，请先 read 文件确认原文（注意空格与换行）。")
    if args.get("replace_all"):
        text = text.replace(old, new)
        count = -1
    else:
        text = text.replace(old, new, 1)
        count = 1
    ws.write_text_file(ctx.username, rel, text)
    return f"已修改 /{rel}" + ("（替换全部匹配）" if count == -1 else "")


@register(
    "list",
    "列出目录内容（文件和子目录），默认 200 条、最多 1000 条。",
    {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "目录路径，根目录用 /"},
            "limit": {"type": "integer"},
            "offset": {"type": "integer"},
        },
    },
    label=lambda a: f"列出目录：{a.get('path', '/')}",
)
def tool_list(ctx: ToolContext, args: dict) -> str:
    rel = ws.normalize_rel(str(args.get("path") or ""))
    limit = min(int(args.get("limit") or 200), 1000)
    offset = max(0, int(args.get("offset") or 0))
    entries = ws.list_dir(ctx.username, rel)
    sliced = entries[offset:offset + limit]
    if not sliced:
        return f"/{rel or ''} 是空的。"
    lines = []
    for e in sliced:
        if e["type"] == "dir":
            lines.append(f"[目录] /{e['path']}")
        else:
            lines.append(f"[文件] /{e['path']}  ({e['size']} B)")
    more = f"\n（共 {len(entries)} 项，还有 {max(0, len(entries) - offset - limit)} 项，用 offset 继续）" if len(entries) > offset + limit else ""
    return "\n".join(lines) + more


def _glob_to_regex(pattern: str) -> re.Pattern:
    i = 0
    res = ""
    while i < len(pattern):
        c = pattern[i]
        if c == "*":
            if i + 1 < len(pattern) and pattern[i + 1] == "*":
                res += ".*"
                i += 1
                if i + 1 < len(pattern) and pattern[i + 1] == "/":
                    i += 1
            else:
                res += "[^/]*"
        elif c == "?":
            res += "[^/]"
        else:
            res += re.escape(c)
        i += 1
    return re.compile("^" + res + "$")


@register(
    "find",
    "按文件名查找文件，支持通配符：* 匹配任意字符，** 匹配任意层目录，? 匹配单个字符。",
    {
        "type": "object",
        "properties": {"pattern": {"type": "string", "description": "文件名模式，如 *.md 或 **/讲义*"}},
        "required": ["pattern"],
    },
    label=lambda a: f"查找文件：{a.get('pattern', '')}",
)
def tool_find(ctx: ToolContext, args: dict) -> str:
    pattern = str(args.get("pattern") or "").replace("\\", "/").strip("/")
    if not pattern:
        raise ToolError("缺少 pattern")
    rx = _glob_to_regex(pattern)
    root = ws.user_root(ctx.username)
    matches = []
    for p in sorted(root.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(root).as_posix()
        if any(part.startswith(".") for part in rel.split("/")):
            continue
        if rx.match(rel) or rx.match(p.name):
            matches.append(rel)
            if len(matches) >= 200:
                break
    if not matches:
        return "没有找到匹配的文件。"
    return "\n".join(f"/{m}" for m in matches)


@register(
    "grep",
    "在文件内容中搜索文本（默认正则，fixedString=true 时按字面量），返回匹配行与行号，contextLines 可带前后文（0–10）。",
    {
        "type": "object",
        "properties": {
            "query": {"type": "string"},
            "include": {"type": "string", "description": "只搜索匹配的文件名或路径（如 *.md）"},
            "fixedString": {"type": "boolean"},
            "caseSensitive": {"type": "boolean"},
            "contextLines": {"type": "integer"},
        },
        "required": ["query"],
    },
    label=lambda a: f"搜索内容：{a.get('query', '')}",
)
def tool_grep(ctx: ToolContext, args: dict) -> str:
    query = str(args.get("query") or "")
    if not query:
        raise ToolError("缺少 query")
    flags = 0 if args.get("caseSensitive") else re.IGNORECASE
    try:
        rx = re.compile(re.escape(query) if args.get("fixedString") else query, flags)
    except re.error as e:
        raise ToolError(f"正则表达式有误：{e}")
    include = str(args.get("include") or "").strip()
    inc_rx = _glob_to_regex(include.replace("**/", "**/")) if include else None
    context = max(0, min(int(args.get("contextLines") or 0), 10))
    root = ws.user_root(ctx.username)
    out: list[str] = []
    total = 0
    for p in sorted(root.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(root).as_posix()
        if any(part.startswith(".") for part in rel.split("/")):
            continue
        ext = _ext(p.name)
        if ext not in _ALLOWED_EXT_TEXT or ext in ("svg",):
            continue
        if inc_rx and not (inc_rx.match(rel) or inc_rx.match(p.name)):
            continue
        try:
            text = ws.read_text_file(ctx.username, rel, 2_000_000)
        except Exception:
            continue
        lines = text.splitlines()
        for i, line in enumerate(lines):
            if rx.search(line):
                total += 1
                if total > 120:
                    out.append("（匹配过多，已截断显示前 120 处）")
                    return "\n".join(out)
                if context:
                    lo = max(0, i - context)
                    hi = min(len(lines), i + context + 1)
                    for j in range(lo, hi):
                        mark = ":" if j == i else " "
                        out.append(f"/{rel}{mark}{j + 1}{mark} {lines[j]}")
                    out.append("--")
                else:
                    out.append(f"/{rel}:{i + 1}: {line}")
    if not out:
        return "没有找到匹配内容。"
    return "\n".join(out)


@register(
    "delete",
    "删除工作区文件或目录。删除非空目录需要 recursive=true。",
    {
        "type": "object",
        "properties": {
            "path": {"type": "string"},
            "recursive": {"type": "boolean"},
        },
        "required": ["path"],
    },
    label=lambda a: f"删除：{a.get('path', '')}",
)
def tool_delete(ctx: ToolContext, args: dict) -> str:
    rel = ws.normalize_rel(str(args.get("path") or ""))
    if not rel:
        raise ToolError("不能删除根目录")
    p = ws.abs_path(ctx.username, rel)
    if not p.exists():
        raise ToolError(f"不存在：/{rel}")
    if p.is_dir():
        if any(p.iterdir()) and not args.get("recursive"):
            raise ToolError("目录不为空，需要 recursive=true 才能删除。")
        import shutil

        shutil.rmtree(p)
        return f"已删除目录 /{rel}"
    p.unlink()
    return f"已删除文件 /{rel}"


@register(
    "view_image",
    "查看并处理工作区中的图片（JPEG/PNG）：可裁切（left/right/top/bottom 为 0–100%）、旋转（0/90/180/270）、增强对比、叠加百分比参考网格。生成处理后的新图片文件供进一步查看。",
    {
        "type": "object",
        "properties": {
            "path": {"type": "string"},
            "left": {"type": "number"}, "right": {"type": "number"},
            "top": {"type": "number"}, "bottom": {"type": "number"},
            "rotate": {"type": "integer", "enum": [0, 90, 180, 270]},
            "enhance": {"type": "boolean", "description": "转灰度并增强对比"},
            "grid": {"type": "boolean", "description": "叠加百分比参考网格"},
        },
        "required": ["path"],
    },
    label=lambda a: f"查看图片：{a.get('path', '')}",
)
def tool_view_image(ctx: ToolContext, args: dict) -> str:
    from PIL import Image, ImageEnhance, ImageDraw, ImageOps

    rel = ws.normalize_rel(str(args.get("path") or ""))
    p = ws.abs_path(ctx.username, rel)
    if not p.is_file():
        raise ToolError(f"图片不存在：/{rel}")
    try:
        img = Image.open(p)
        img.load()
    except Exception as e:
        raise ToolError(f"无法打开图片：{e}")
    img = img.convert("RGB")
    rotate = int(args.get("rotate") or 0)
    if rotate in (90, 180, 270):
        img = img.rotate(-rotate, expand=True)
    left = float(args.get("left") if args.get("left") is not None else 0)
    top = float(args.get("top") if args.get("top") is not None else 0)
    right = float(args.get("right") if args.get("right") is not None else 100)
    bottom = float(args.get("bottom") if args.get("bottom") is not None else 100)
    if not (0 <= left < right <= 100 and 0 <= top < bottom <= 100):
        raise ToolError("裁切范围需满足 0 ≤ left < right ≤ 100，0 ≤ top < bottom ≤ 100")
    w, h = img.size
    box = (int(w * left / 100), int(h * top / 100), max(int(w * left / 100) + 1, int(w * right / 100)), max(int(h * top / 100) + 1, int(h * bottom / 100)))
    img = img.crop(box)
    if args.get("enhance"):
        img = ImageOps.grayscale(img)
        img = ImageEnhance.Contrast(img).enhance(1.8)
        img = img.convert("RGB")
    if args.get("grid"):
        draw = ImageDraw.Draw(img)
        gw, gh = img.size
        for i in range(1, 10):
            x = int(gw * i / 10)
            y = int(gh * i / 10)
            draw.line([(x, 0), (x, gh)], fill=(0, 160, 255), width=1)
            draw.line([(0, y), (gw, y)], fill=(0, 160, 255), width=1)
            draw.text((x + 3, 3), str(i * 10), fill=(0, 100, 200))
            draw.text((3, y + 3), str(i * 10), fill=(0, 100, 200))
    out_rel = f"output/view-{new_id()[:8]}.png"
    out_path = ws.abs_path(ctx.username, out_rel)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, "PNG")
    return f"已处理并保存为 /{out_rel}（{img.size[0]}×{img.size[1]} px）。用 ![查看](/{out_rel}) 或文件卡片展示给同学。"
