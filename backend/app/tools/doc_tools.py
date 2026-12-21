"""check_document / export_document / count_words."""
import io
import os
import re
import tempfile
import zipfile
from pathlib import Path
from typing import Any

from .. import workspace as ws
from .context import ToolContext, ToolError, register

try:
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.lib import colors as rl_colors
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import (
        Paragraph, Spacer, Image as RLImage, Table, TableStyle, PageBreak, Preformatted,
    )
    from reportlab.platypus import SimpleDocTemplate

    HAVE_REPORTLAB = True
except Exception:  # pragma: no cover
    HAVE_REPORTLAB = False

_FONT_REGISTERED = None


def _register_font() -> str:
    global _FONT_REGISTERED
    if _FONT_REGISTERED:
        return _FONT_REGISTERED
    name = "XZCJK"
    for cand in (
        r"C:\Windows\Fonts\msyh.ttc",
        r"C:\Windows\Fonts\simsun.ttc",
        r"C:\Windows\Fonts\simhei.ttf",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
        "/System/Library/Fonts/PingFang.ttc",
    ):
        if os.path.exists(cand):
            try:
                if cand.lower().endswith(".ttc"):
                    pdfmetrics.registerFont(TTFont(name, cand, subfontIndex=0))
                else:
                    pdfmetrics.registerFont(TTFont(name, cand))
                _FONT_REGISTERED = name
                return name
            except Exception:
                continue
    try:
        pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
        _FONT_REGISTERED = "STSong-Light"
    except Exception:
        _FONT_REGISTERED = "Helvetica"
    return _FONT_REGISTERED


# ---------------------------------------------------------------------------
# check_document
# ---------------------------------------------------------------------------

_IMAGE_RE = re.compile(r"!\[([^\]]*)\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")


def _validate_math_segment(seg: str, line_no: int, problems: list[str]) -> None:
    s = seg.strip()
    if not s:
        problems.append(f"第 {line_no} 行：空的数学公式")
        return
    depth = 0
    i = 0
    while i < len(s):
        c = s[i]
        if c == "\\":
            i += 2
            continue
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth < 0:
                problems.append(f"第 {line_no} 行：公式花括号不匹配（多余的 }}）")
                return
        i += 1
    if depth != 0:
        problems.append(f"第 {line_no} 行：公式花括号不配对（缺少 }}）")
    left = len(re.findall(r"\\left\b", s))
    right = len(re.findall(r"\\right\b", s))
    if left != right:
        problems.append(f"第 {line_no} 行：\\left 与 \\right 数量不一致")
    begins = re.findall(r"\\begin\{([a-zA-Z*]+)\}", s)
    ends = re.findall(r"\\end\{([a-zA-Z*]+)\}", s)
    if sorted(begins) != sorted(ends):
        problems.append(f"第 {line_no} 行：\\begin 与 \\end 环境不配对")


def check_markdown(username: str, rel: str) -> dict:
    text = ws.read_text_file(username, rel)
    rel_n = ws.normalize_rel(rel)
    base_dir = rel_n.rsplit("/", 1)[0] if "/" in rel_n else ""
    lines = text.splitlines()
    problems: list[str] = []
    math_segments = 0
    images = 0
    smiles_blocks = 0
    smiles_problems = 0

    in_fence = False
    fence_marker = ""
    fence_lang = ""
    fence_start = 0
    in_display = False
    display_buf: list[str] = []
    display_start = 0

    for idx, line in enumerate(lines, 1):
        stripped = line.strip()
        if in_fence:
            if stripped.startswith(fence_marker) and set(stripped) == {fence_marker[0]}:
                if fence_lang == "smiles":
                    smiles_blocks += 1
                    body = "\n".join(fence_buf).strip()
                    probs = _check_smiles_block(body)
                    if probs:
                        smiles_problems += 1
                        for p in probs:
                            problems.append(f"第 {fence_start} 行 smiles 块：{p}")
                in_fence = False
            else:
                fence_buf.append(line)
            continue

        # display math $$
        if in_display:
            if "$$" in line:
                before, _, after = line.partition("$$")
                display_buf.append(before)
                math_segments += 1
                _validate_math_segment("\n".join(display_buf), display_start, problems)
                in_display = False
                display_buf = []
                rest = after
                # handle remaining inline math on the same line
                n_dollar = rest.count("$")
                if n_dollar % 2 == 1:
                    problems.append(f"第 {idx} 行：行内公式 $ 不成对")
                math_segments += n_dollar // 2
            else:
                display_buf.append(line)
            continue

        m = re.match(r"^\s*(```+|~~~+)", line)
        if m:
            in_fence = True
            fence_marker = m.group(1)
            fence_lang = line.strip()[len(fence_marker):].strip().split(" ")[0].lower() if line.strip()[len(fence_marker):].strip() else ""
            fence_start = idx
            fence_buf = []
            continue

        if stripped.startswith("$$"):
            rest = stripped[2:]
            if "$$" in rest:
                # single-line display math $$...$$
                content, _, after = rest.partition("$$")
                math_segments += 1
                _validate_math_segment(content, idx, problems)
                if after.strip():
                    n_d = after.count("$")
                    if n_d % 2 == 1:
                        problems.append(f"第 {idx} 行：公式定界符 $ 不完整")
                    math_segments += n_d // 2
            else:
                in_display = True
                display_buf = [rest]
                display_start = idx
            # strip prose prefix? handled
        else:
            # inline math: find $...$ pairs
            dollars: list[int] = []
            j = 0
            while j < len(line):
                if line[j] == "\\":
                    j += 2
                    continue
                if line[j] == "$":
                    if j + 1 < len(line) and line[j + 1] == "$":
                        # display inside prose
                        j += 2
                        continue
                    dollars.append(j)
                j += 1
            # ignore $$ pairs counted above crudely: count single $ only when not adjacent
            if len(dollars) % 2 == 1:
                problems.append(f"第 {idx} 行：行内公式定界符 $ 不成对（多出或缺少一个 $）")
            for k in range(0, len(dollars) - 1, 2):
                content = line[dollars[k] + 1:dollars[k + 1]]
                math_segments += 1
                _validate_math_segment(content, idx, problems)
                if stripped.startswith("|") and "|" in content:
                    problems.append(f"第 {idx} 行：表格中的公式含竖线 |，会破坏表格；请改用 \\lvert x\\rvert 或 \\mid")

        # images
        for mimg in _IMAGE_RE.finditer(line):
            images += 1
            target = mimg.group(2).strip()
            if re.match(r"^(https?:)?//", target) or target.startswith("data:"):
                continue
            ref_rel = target
            if target.startswith("workspace:/"):
                ref_rel = target[len("workspace:/"):]
            elif target.startswith("/"):
                ref_rel = target.lstrip("/")
            else:
                ref_rel = (base_dir + "/" + target) if base_dir else target
            try:
                if not ws.file_exists(username, ref_rel):
                    problems.append(f"第 {idx} 行：图片引用找不到文件：{target}")
            except Exception:
                problems.append(f"第 {idx} 行：图片路径不合法：{target}")

    if in_display:
        problems.append(f"第 {display_start} 行：$$ 显示公式没有闭合")
    if in_fence and fence_lang == "smiles":
        problems.append(f"第 {fence_start} 行：smiles 代码块没有闭合")

    ok = not problems
    report = f"math segments: {math_segments}, images: {images}, smiles blocks: {smiles_blocks}, problems: {len(problems)}"
    return {
        "ok": ok,
        "mathSegments": math_segments,
        "images": images,
        "smilesBlocks": smiles_blocks,
        "smilesProblems": smiles_problems,
        "problems": problems,
        "report": report,
    }


def _check_smiles_block(body: str) -> list[str]:
    probs: list[str] = []
    lines = [ln.strip() for ln in body.splitlines() if ln.strip()]
    if not lines:
        return ["smiles 块是空的"]
    is_route = ">>" in body or "> " in body or "<=>" in body
    if is_route:
        arrow_count = 0
        for i, ln in enumerate(lines, 1):
            if ln.startswith(">>") or ln.startswith("<=>") or ln.startswith(">") or ln.startswith("<"):
                arrow_count += 1
                cond = ln.lstrip("><= ").split("__")[0].strip()
                # conditions may contain Chinese; fine
                continue
            # molecule line: "SMILES 名称" or "unique_smiles ..."
            token = ln.split()[0]
            p = _validate_smiles_token(token)
            if p:
                probs.append(f"第 {i} 行「{ln[:30]}」{p}")
        if arrow_count == 0:
            probs.append("反应路线需要至少一条以 >> 或 <=> 开头的箭头行")
    else:
        for i, ln in enumerate(lines, 1):
            token = ln.split()[0]
            p = _validate_smiles_token(token)
            if p:
                probs.append(f"第 {i} 行「{ln[:30]}」{p}")
    return probs


def _validate_smiles_token(s: str) -> str | None:
    if not s:
        return None
    depth = 0
    bracket = 0
    for c in s:
        if c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth < 0:
                return "括号 ) 多余"
        elif c == "[":
            bracket += 1
        elif c == "]":
            bracket -= 1
            if bracket < 0:
                return "方括号 ] 多余"
    if depth != 0:
        return "圆括号不配对"
    if bracket != 0:
        return "方括号不配对"
    # ring closures: count digit occurrences
    counts: dict[str, int] = {}
    for c in s:
        if c.isdigit():
            counts[c] = counts.get(c, 0) + 1
    for d, n in counts.items():
        if n % 2 == 1:
            return f"环闭合数字 {d} 没有成对出现"
    if not re.match(r"^[A-Za-z0-9@+\-\[\]()=#$:/\\.%*]+$", s):
        return "含有无法识别的字符"
    return None


@register(
    "check_document",
    "校验工作区中的 Markdown 文档：数学公式定界符与括号配对、表格中公式的竖线、图片引用是否存在、smiles/反应路线代码块是否可解析。返回问题列表和统计。"
    "注意：只检查格式与渲染问题，不判断推导是否成立、化学反应是否真实、教学逻辑或答案是否正确。",
    {
        "type": "object",
        "properties": {"path": {"type": "string", "description": "要检查的 Markdown 文件路径"}},
        "required": ["path"],
    },
    label=lambda a: f"校验文档：{a.get('path', '')}",
)
def tool_check_document(ctx: ToolContext, args: dict) -> str:
    rel = ws.normalize_rel(str(args.get("path") or ""))
    if not ws.file_exists(ctx.username, rel):
        raise ToolError(f"文件不存在：/{rel}")
    res = check_markdown(ctx.username, rel)
    import json

    lines = [res["report"]]
    if res["problems"]:
        lines.append("发现的问题：")
        lines.extend("  - " + p for p in res["problems"][:60])
    else:
        lines.append("✅ 没有发现问题。")
    lines.append(json.dumps({k: v for k, v in res.items() if k != "report"}, ensure_ascii=False))
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# export_document -> PDF
# ---------------------------------------------------------------------------

DEFAULT_LAYOUT = {
    "preset": "阅读",
    "fontSize": 12.5,
    "lineHeight": 1.9,
    "marginTop": 20,
    "marginSide": 20,
    "marginBottom": 20,
    "spacing": 0.7,
    "figureHeight": 120,
    "chemistryScale": 0.8,
    "tableBreak": True,
}
COMPACT_LAYOUT = {
    "preset": "紧凑",
    "fontSize": 10.5,
    "lineHeight": 1.45,
    "marginTop": 12,
    "marginSide": 13,
    "marginBottom": 15,
    "spacing": 0.5,
    "figureHeight": 90,
    "chemistryScale": 0.7,
    "tableBreak": True,
}


def _norm_layout(raw: Any) -> dict:
    out = dict(DEFAULT_LAYOUT)
    if isinstance(raw, dict):
        if raw.get("preset") == "紧凑" and not any(k in raw for k in ("fontSize", "lineHeight")):
            out.update(COMPACT_LAYOUT)
        for k in ("fontSize", "lineHeight", "marginTop", "marginSide", "marginBottom", "spacing", "figureHeight", "chemistryScale"):
            if raw.get(k) is not None:
                try:
                    out[k] = float(raw[k])
                except (TypeError, ValueError):
                    pass
        if raw.get("tableBreak") is not None:
            out["tableBreak"] = bool(raw["tableBreak"])
        if raw.get("preset"):
            out["preset"] = str(raw["preset"])
    out["fontSize"] = min(14.0, max(9.0, out["fontSize"]))
    out["lineHeight"] = min(2.0, max(1.2, out["lineHeight"]))
    out["marginTop"] = min(30.0, max(10.0, out["marginTop"]))
    out["marginSide"] = min(30.0, max(10.0, out["marginSide"]))
    out["marginBottom"] = min(30.0, max(15.0, out["marginBottom"]))
    out["spacing"] = min(1.2, max(0.3, out["spacing"]))
    out["figureHeight"] = min(200.0, max(30.0, out["figureHeight"]))
    out["chemistryScale"] = min(1.0, max(0.5, out["chemistryScale"]))
    return out


class _MathRenderer:
    """Render LaTeX formulas to PNG via matplotlib mathtext (cached in a temp dir)."""

    def __init__(self, tmpdir: str, fontsize: float, dpi: int = 200):
        self.tmpdir = tmpdir
        self.fontsize = fontsize
        self.dpi = dpi
        self.cache: dict[str, tuple[str, float, float] | None] = {}
        self.n = 0
        self.warned = False

    def render(self, tex: str) -> tuple[str, float, float] | None:
        key = tex.strip()
        if key in self.cache:
            return self.cache[key]
        path = None
        try:
            from matplotlib import mathtext

            from PIL import Image

            self.n += 1
            out = os.path.join(self.tmpdir, f"m{self.n}.png")
            s = key
            s = s.replace("\\dfrac", "\\frac").replace("\\tfrac", "\\frac")
            s = re.sub(r"\\text\{([^{}]*)\}", lambda m: r"\mathrm{" + m.group(1).replace(" ", r"\ ") + "}", s)
            s = re.sub(r"\\ce\{([^{}]*)\}", lambda m: r"\mathrm{" + m.group(1) + "}", s)
            mathtext.math_to_image("$" + s + "$", out, dpi=self.dpi, format="png")
            with Image.open(out) as im:
                w, h = im.size
            path = (out, w * 72.0 / self.dpi, h * 72.0 / self.dpi)
        except Exception:
            path = None
        self.cache[key] = path
        return path


def _xml_escape(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


class _InlineConverter:
    def __init__(self, mathr: _MathRenderer, font: str, fontsize: float, usable_w: float, wide: list[dict]):
        self.mathr = mathr
        self.font = font
        self.fontsize = fontsize
        self.usable_w = usable_w
        self.wide = wide

    def to_para(self, text: str) -> str:
        out: list[str] = []
        i = 0
        n = len(text)
        buf: list[str] = []

        def flush():
            if buf:
                out.append(_xml_escape("".join(buf)))
                buf.clear()

        while i < n:
            c = text[i]
            if c == "\\" and i + 1 < n and text[i + 1] in "$%&#_{}":
                buf.append(text[i + 1])
                i += 2
                continue
            if c == "$":
                # find closing
                j = i + 1
                while j < n and text[j] != "$":
                    if text[j] == "\\":
                        j += 2
                        continue
                    j += 1
                if j < n:
                    tex = text[i + 1:j]
                    flush()
                    r = self.mathr.render(tex)
                    if r:
                        path, w_pt, h_pt = r
                        target_h = self.fontsize * 1.28
                        scale = target_h / h_pt if h_pt else 1.0
                        w = w_pt * scale
                        if w > self.usable_w:
                            self.wide.append({"formula": tex[:60], "ratio": round(w / self.usable_w, 2)})
                            s = self.usable_w / w
                            w *= s
                            target_h *= s
                        out.append(f'<img src="{path}" width="{w:.1f}" height="{target_h:.1f}" valign="-2"/>')
                    else:
                        out.append(_xml_escape(text[i:j + 1]))
                    i = j + 1
                    continue
            if c == "*" and i + 1 < n and text[i + 1] == "*":
                j = text.find("**", i + 2)
                if j > 0:
                    flush()
                    out.append("<b>" + self._plain(text[i + 2:j]) + "</b>")
                    i = j + 2
                    continue
            if c == "`":
                j = text.find("`", i + 1)
                if j > 0:
                    flush()
                    out.append('<font face="Courier" size="' + str(max(7, self.fontsize - 1.5)) + '">' + _xml_escape(text[i + 1:j]) + "</font>")
                    i = j + 1
                    continue
            if c == "[":
                m = re.match(r"\[([^\]]+)\]\(([^)]+)\)", text[i:])
                if m:
                    flush()
                    out.append(_xml_escape(m.group(1)))
                    i += m.end()
                    continue
            buf.append(c)
            i += 1
        flush()
        html_str = "".join(out)
        # italic single-star pairs (simple)
        html_str = re.sub(r"(?<!\*)\*([^*\n]+)\*(?!\*)", r"<i>\1</i>", html_str)
        return html_str

    def _plain(self, s: str) -> str:
        s = _xml_escape(s)
        s = re.sub(r"\$([^$]+)\$", lambda m: _xml_escape(m.group(1)), s)
        return s

    def plain_text(self, text: str) -> str:
        """Strip markdown/math to plain text for table cells."""
        t = re.sub(r"!\[([^\]]*)\]\([^)]+\)", r"\1", text)
        t = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", t)
        t = re.sub(r"\*\*([^*]+)\*\*", r"\1", t)
        t = re.sub(r"`([^`]+)`", r"\1", t)
        t = t.replace("$", "")
        return t


def _find_image_path(username: str, md_rel: str, target: str) -> tuple[str | None, str]:
    """Return (abs path or None, display path)."""
    t = target.strip()
    if re.match(r"^(https?:)?//", t):
        return None, t
    md_rel_n = ws.normalize_rel(md_rel)
    base_dir = md_rel_n.rsplit("/", 1)[0] if "/" in md_rel_n else ""
    if t.startswith("workspace:/"):
        ref = t[len("workspace:/"):]
    elif t.startswith("/"):
        ref = t.lstrip("/")
    else:
        ref = (base_dir + "/" + t) if base_dir else t
    try:
        ref_n = ws.normalize_rel(ref)
        if ws.file_exists(username, ref_n):
            return str(ws.abs_path(username, ref_n)), ref_n
    except Exception:
        pass
    return None, ref


def _svg_to_flowable(path: str, max_w: float, max_h: float):
    try:
        from svglib.svglib import svg2rlg
        from reportlab.graphics import renderPDF

        drawing = svg2rlg(path)
        if drawing is None:
            return None
        dw, dh = drawing.width or 1, drawing.height or 1
        scale = min(max_w / dw, max_h / dh, 1.5)
        drawing.scale(scale, scale)
        drawing.width = dw * scale
        drawing.height = dh * scale
        return drawing
    except Exception:
        return None


def _image_flowable(username: str, md_rel: str, target: str, usable_w: float, figure_h_mm: float, missing: list[str]):
    abs_p, ref = _find_image_path(username, md_rel, target)
    if not abs_p:
        missing.append(target)
        return None, ref
    ext = abs_p.rsplit(".", 1)[-1].lower() if "." in abs_p else ""
    if ext == "svg":
        fl = _svg_to_flowable(abs_p, usable_w, figure_h_mm * mm)
        return fl, ref
    try:
        from PIL import Image as PILImage

        with PILImage.open(abs_p) as im:
            w, h = im.size
        if w <= 0 or h <= 0:
            return None, ref
        im_w = usable_w
        im_h = im_w * h / w
        max_h = figure_h_mm * mm
        if im_h > max_h:
            im_h = max_h
            im_w = im_h * w / h
        return RLImage(abs_p, width=im_w, height=im_h), ref
    except Exception:
        return None, ref


def _export_pdf(username: str, md_rel: str, layout: dict, out_rel: str) -> dict:
    if not HAVE_REPORTLAB:
        raise ToolError("服务器缺少 PDF 生成组件（reportlab）")
    from reportlab.platypus import KeepTogether

    text = ws.read_text_file(username, md_rel)
    md_rel_n = ws.normalize_rel(md_rel)
    base_dir = md_rel_n.rsplit("/", 1)[0] if "/" in md_rel_n else ""
    font = _register_font()
    fs = layout["fontSize"]
    leading = fs * layout["lineHeight"]
    usable_w = A4[0] - layout["marginSide"] * 2 * mm

    tmpdir = tempfile.mkdtemp(prefix="xzpdf_")
    mathr = _MathRenderer(tmpdir, fs)
    conv = _InlineConverter(mathr, font, fs, usable_w, [])

    body_style = ParagraphStyle("body", fontName=font, fontSize=fs, leading=leading, spaceAfter=fs * layout["spacing"] * 0.9, wordWrap="CJK")
    quote_style = ParagraphStyle("quote", parent=body_style, leftIndent=10, textColor=rl_colors.HexColor("#374151"), backColor=rl_colors.HexColor("#f3f4f6"), borderPadding=(4, 6, 4, 6), spaceBefore=4)
    code_style = ParagraphStyle("code", fontName="Courier", fontSize=max(8, fs - 2.5), leading=max(10, (fs - 2.5) * 1.45), backColor=rl_colors.HexColor("#f6f6f7"), leftIndent=6, borderPadding=(5, 6, 5, 6), spaceAfter=fs * 0.6)
    H1 = ParagraphStyle("h1", fontName=font, fontSize=fs * 1.5, leading=fs * 1.5 * 1.4, spaceBefore=fs * 1.0, spaceAfter=fs * 0.5, wordWrap="CJK")
    H2 = ParagraphStyle("h2", fontName=font, fontSize=fs * 1.28, leading=fs * 1.28 * 1.4, spaceBefore=fs * 0.9, spaceAfter=fs * 0.4, wordWrap="CJK")
    H3 = ParagraphStyle("h3", fontName=font, fontSize=fs * 1.12, leading=fs * 1.12 * 1.4, spaceBefore=fs * 0.8, spaceAfter=fs * 0.3, wordWrap="CJK")
    cell_style = ParagraphStyle("cell", fontName=font, fontSize=max(8.0, fs - 2.0), leading=max(10, (fs - 2.0) * 1.45), wordWrap="CJK")
    center_style = ParagraphStyle("center", parent=body_style, alignment=1)

    story: list = []
    missing_assets: list[str] = []
    used_wide: list[dict] = []
    conv.wide = used_wide

    lines = text.splitlines()
    i = 0
    n = len(lines)
    para_buf: list[str] = []

    def flush_para():
        nonlocal para_buf
        if not para_buf:
            return
        raw = " ".join(x.strip() for x in para_buf).strip()
        para_buf = []
        if not raw:
            return
        html_s = conv.to_para(raw)
        story.append(Paragraph(html_s, body_style))

    while i < n:
        line = lines[i]
        stripped = line.strip()

        # standalone images
        mimg = re.fullmatch(r"!\[([^\]]*)\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)", stripped)
        if mimg and not para_buf:
            # make sure it's really standalone (next line not text continuation)
            flush_para()
            fl, ref = _image_flowable(username, md_rel_n, mimg.group(2), usable_w, layout["figureHeight"], missing_assets)
            if fl is not None:
                story.append(KeepTogether([Spacer(1, 4), fl, Spacer(1, 4)]))
                story.append(Paragraph(_xml_escape(mimg.group(1) or "插图"), ParagraphStyle("cap", parent=body_style, alignment=1, fontSize=fs * 0.82, textColor=rl_colors.HexColor("#6b7280"))))
            else:
                story.append(Paragraph(f"[图片无法嵌入：{_xml_escape(mimg.group(2))}]", body_style))
            i += 1
            continue

        # fence
        m = re.match(r"^\s*(```+|~~~+)(.*)$", line)
        if m:
            flush_para()
            marker = m.group(1)
            lang = (m.group(2) or "").strip().split(" ")[0].lower()
            buf: list[str] = []
            i += 1
            while i < n and not lines[i].strip().startswith(marker[:3]):
                buf.append(lines[i])
                i += 1
            i += 1
            code_text = "\n".join(buf)
            if lang == "smiles":
                pretty = _smiles_pretty(code_text)
                story.append(Preformatted(pretty, code_style))
            else:
                story.append(Preformatted(code_text[:12000], code_style))
            continue

        # display math (multi-line $$)
        if stripped.startswith("$$"):
            flush_para()
            rest = stripped[2:]
            buf = []
            if "$$" in rest:
                tex = rest.split("$$", 1)[0]
                i += 1
            else:
                buf.append(rest)
                i += 1
                while i < n and "$$" not in lines[i]:
                    buf.append(lines[i])
                    i += 1
                tail = lines[i] if i < n else ""
                buf.append(tail.split("$$", 1)[0])
                i += 1
                tex = "\n".join(buf)
            r = mathr.render(tex)
            if r:
                path, w_pt, h_pt = r
                target_h = min(fs * 1.6, max(fs * 1.15, h_pt * fs / 12.0))
                scale = target_h / h_pt if h_pt else 1
                w = w_pt * scale
                if w > usable_w:
                    used_wide.append({"formula": tex.strip()[:60], "ratio": round(w / usable_w, 2)})
                    s = usable_w / w
                    w *= s
                    target_h *= s
                story.append(KeepTogether([Spacer(1, 3), RLImage(path, width=w, height=target_h, hAlign="CENTER"), Spacer(1, 3)]))
            else:
                story.append(Paragraph(_xml_escape(tex), center_style))
            continue

        # headings
        mh = re.match(r"^(#{1,6})\s+(.*)$", stripped)
        if mh:
            flush_para()
            level = len(mh.group(1))
            style = H1 if level == 1 else (H2 if level == 2 else H3)
            story.append(Paragraph(conv.to_para(mh.group(2)), style))
            i += 1
            continue

        if stripped in ("---", "***", "___"):
            flush_para()
            story.append(Spacer(1, fs * 0.8))
            i += 1
            continue

        # table
        if stripped.startswith("|") and i + 1 < n and re.match(r"^\s*\|?\s*:?-{2,}", lines[i + 1].strip()):
            flush_para()
            rows: list[list[str]] = []
            while i < n and lines[i].strip().startswith("|"):
                rows.append([c.strip() for c in lines[i].strip().strip("|").split("|")])
                i += 1
            # drop separator row
            data = [r for idx, r in enumerate(rows) if idx != 1]
            if data:
                ncols = max(len(r) for r in data)
                tdata = []
                for r in data:
                    r = r + [""] * (ncols - len(r))
                    tdata.append([Paragraph(_xml_escape(conv.plain_text(c)), cell_style) for c in r])
                col_w = usable_w / ncols
                tbl = Table(tdata, colWidths=[col_w] * ncols, repeatRows=1)
                tbl.setStyle(TableStyle([
                    ("GRID", (0, 0), (-1, -1), 0.5, rl_colors.HexColor("#d1d5db")),
                    ("BACKGROUND", (0, 0), (-1, 0), rl_colors.HexColor("#f3f4f6")),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 5), ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                    ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                ]))
                story.append(tbl)
                story.append(Spacer(1, fs * 0.5))
            continue

        # blockquote
        if stripped.startswith(">"):
            flush_para()
            qbuf = []
            while i < n and lines[i].strip().startswith(">"):
                qbuf.append(lines[i].strip()[1:].strip())
                i += 1
            story.append(Paragraph(conv.to_para(" ".join(qbuf)), quote_style))
            continue

        # lists
        ml = re.match(r"^(\s*)([-*+]|\d+[.)])\s+(.*)$", line)
        if ml:
            flush_para()
            indent = len(ml.group(1))
            bullet = "•" if ml.group(2) in ("-", "*", "+") else ml.group(2)
            style = ParagraphStyle("li", parent=body_style, leftIndent=14 + (8 if indent >= 2 else 0), bulletIndent=4 + (8 if indent >= 2 else 0))
            story.append(Paragraph(conv.to_para(ml.group(3)), style, bulletText=bullet))
            i += 1
            continue

        if not stripped:
            flush_para()
            i += 1
            continue

        para_buf.append(line)
        i += 1

    flush_para()

    if not story:
        story.append(Paragraph("（空文档）", body_style))

    out_path = ws.abs_path(username, out_rel)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    doc = SimpleDocTemplate(
        str(out_path), pagesize=A4,
        leftMargin=layout["marginSide"] * mm, rightMargin=layout["marginSide"] * mm,
        topMargin=layout["marginTop"] * mm, bottomMargin=layout["marginBottom"] * mm,
        title=md_rel_n.rsplit("/", 1)[-1].rsplit(".", 1)[0],
        author="TF AI",
    )
    try:
        doc.build(story)
    except Exception as e:  # pragma: no cover
        raise ToolError(f"PDF 生成失败：{type(e).__name__}: {e}")
    pages = int(getattr(doc, "page", 0) or 1)
    size = out_path.stat().st_size
    # cleanup temp dir
    try:
        import shutil

        shutil.rmtree(tmpdir, ignore_errors=True)
    except Exception:
        pass
    return {
        "pages": pages,
        "size": size,
        "layout": layout,
        "missingAssets": missing_assets,
        "smilesProblems": [],
        "wideFormulas": used_wide,
        "unrendered": [],
    }


def _smiles_pretty(code: str) -> str:
    out = []
    for ln in code.splitlines():
        s = ln.strip()
        if s.startswith(">>") or s.startswith("<=>"):
            out.append("  " + s)
        elif s:
            parts = s.split(None, 1)
            if len(parts) == 2:
                out.append(f"  {parts[1]}  [{parts[0]}]")
            else:
                out.append("  " + s)
    return "\n".join(out)


@register(
    "export_document",
    "把工作区里的 Markdown 讲义导出为 PDF 或 ZIP。layout 可设 preset(阅读/紧凑)、fontSize(9–14)、lineHeight(1.2–2)、"
    "marginTop/marginSide/marginBottom(10–30mm)、spacing(0.3–1.2)、figureHeight(30–200mm)、chemistryScale(0.5–1)。"
    "输出文件首行会给出形如「PDF: /output/exports/讲义.pdf（N 页）」。导出前先用 check_document 检查，导出后查看返回的页数、wideFormulas（过宽公式）、missingAssets 等报告；"
    "PDF 为固定版式，不保留聊天中的交互滑块/动画；ZIP 适合保留 Markdown 与配套图片继续编辑（不删内容）。",
    {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "要导出的 Markdown 文件路径"},
            "format": {"type": "string", "enum": ["pdf", "zip"], "description": "pdf 或 zip"},
            "layout": {"type": "object", "description": "版面参数"},
        },
        "required": ["path"],
    },
    label=lambda a: f"导出文档（{'PDF' if (a.get('format') or 'pdf') == 'pdf' else 'ZIP'}）",
)
def tool_export_document(ctx: ToolContext, args: dict) -> str:
    rel = ws.normalize_rel(str(args.get("path") or ""))
    if not ws.file_exists(ctx.username, rel):
        raise ToolError(f"文件不存在：/{rel}")
    fmt = str(args.get("format") or "pdf").lower()
    if fmt not in ("pdf", "zip"):
        raise ToolError("format 只支持 pdf 或 zip")
    layout = _norm_layout(args.get("layout"))
    stem = ws.safe_upload_name(rel.rsplit("/", 1)[-1]).rsplit(".", 1)[0] or "document"
    if fmt == "pdf":
        out_rel = f"output/exports/{stem}.pdf"
        info = _export_pdf(ctx.username, rel, layout, out_rel)
        import json

        first = f"PDF: /{out_rel}（{info['pages']} 页）"
        summary = {
            "pages": info["pages"], "size": info["size"], "layout": info["layout"],
            "missingAssets": info["missingAssets"], "wideFormulas": info["wideFormulas"],
            "smilesProblems": info["smilesProblems"], "unrendered": info["unrendered"],
        }
        extra = []
        if info["missingAssets"]:
            extra.append("缺少的图片：" + "、".join(info["missingAssets"][:10]))
        if info["wideFormulas"]:
            extra.append("有过宽的公式已自动缩小：" + "；".join(f"{w['formula']}（×{w['ratio']}）" for w in info["wideFormulas"][:5]))
        return first + "\n" + json.dumps(summary, ensure_ascii=False) + ("\n" + "\n".join(extra) if extra else "")
    # zip: markdown + local images
    out_rel = f"output/exports/{stem}.zip"
    out_path = ws.abs_path(ctx.username, out_rel)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    text = ws.read_text_file(ctx.username, rel)
    base_dir = rel.rsplit("/", 1)[0] if "/" in rel else ""
    count = 1
    with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(stem + ".md", text)
        for mimg in _IMAGE_RE.finditer(text):
            target = mimg.group(2)
            abs_p, ref = _find_image_path(ctx.username, rel, target)
            if abs_p and os.path.isfile(abs_p):
                arc = ref if not ref.startswith("/") else ref.lstrip("/")
                zf.write(abs_p, arc)
                count += 1
    return f"ZIP: /{out_rel}（{count} 个文件）\n已打包 {count} 个文件（Markdown 与引用的本地图片）。"


@register(
    "count_words",
    "统计文本的字数：中文字符数、英文单词数、总字符数、段落数。批改作文或统计字数时可用。",
    {
        "type": "object",
        "properties": {"text": {"type": "string", "description": "要统计的文本"}},
        "required": ["text"],
    },
    label=lambda a: "统计词数",
)
def tool_count_words(ctx: ToolContext, args: dict) -> str:
    text = str(args.get("text") or "")
    cjk = len(re.findall(r"[一-鿿]", text))
    words = len(re.findall(r"[A-Za-z]+(?:'[A-Za-z]+)?", text))
    paras = len([p for p in re.split(r"\n\s*\n", text) if p.strip()])
    return f"中文字符：{cjk}\n英文单词：{words}\n总字符（含空格）：{len(text)}\n总字符（不含空白）：{len(re.sub(r'\\s', '', text))}\n段落数：{paras}"
