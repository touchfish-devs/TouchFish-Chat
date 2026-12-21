"""render_figure: declarative JSON -> static SVG math figure with 11 item types."""
import ast
import html
import math
import re
from typing import Any, Callable, Optional

from .. import workspace as ws
from .context import ToolContext, ToolError, register

COLORS = {
    "blue": "#2563eb", "navy": "#1e3a8a", "red": "#dc2626", "teal": "#0d9488",
    "green": "#16a34a", "purple": "#7c3aed", "orange": "#ea580c", "gray": "#6b7280",
    "black": "#111827",
}
DASH = {"solid": "", "dashed": "6 4", "dotted": "1.5 4", "dashdot": "6 3 1.5 3"}

MATH_SYMBOLS = [
    ("\\le", "≤"), ("\\leq", "≤"), ("\\ge", "≥"), ("\\geq", "≥"), ("\\ne", "≠"), ("\\neq", "≠"),
    ("\\to", "→"), ("\\rightarrow", "→"), ("\\infty", "∞"), ("\\pi", "π"), ("\\cdot", "·"),
    ("\\times", "×"), ("\\pm", "±"), ("\\mp", "∓"), ("\\approx", "≈"), ("\\alpha", "α"),
    ("\\beta", "β"), ("\\gamma", "γ"), ("\\theta", "θ"), ("\\lambda", "λ"), ("\\mu", "μ"),
    ("\\Delta", "Δ"), ("\\triangle", "△"), ("\\angle", "∠"), ("\\perp", "⊥"), ("\\parallel", "∥"),
    ("\\left", ""), ("\\right", ""), ("\\,", " "), ("\\;", " "), ("\\ ", " "),
]

SAFE_FUNCS = {
    "sin": math.sin, "cos": math.cos, "tan": math.tan, "asin": math.asin, "acos": math.acos,
    "atan": math.atan, "sinh": math.sinh, "cosh": math.cosh, "tanh": math.tanh,
    "sqrt": math.sqrt, "abs": abs, "exp": math.exp, "log": math.log, "ln": math.log,
    "log10": math.log10, "floor": math.floor, "ceil": math.ceil, "min": min, "max": max,
    "pow": pow, "pi": math.pi, "e": math.e, "sign": lambda v: (v > 0) - (v < 0),
}
_ALLOWED_NAMES = set(SAFE_FUNCS) | {"x", "y", "t"}


def compile_expr(expr: str) -> Callable[[float], float]:
    src = str(expr or "").strip().replace("^", "**")
    if not src:
        raise ToolError("表达式为空")
    if len(src) > 500:
        raise ToolError("表达式过长")
    if not re.match(r"^[0-9A-Za-z_+\-*/().,% \t]+$", src):
        raise ToolError(f"表达式含不支持的字符：{expr}")
    try:
        tree = ast.parse(src, mode="eval")
    except SyntaxError as e:
        raise ToolError(f"表达式语法错误：{expr}（{e.msg}）")
    for node in ast.walk(tree):
        if isinstance(node, ast.Name):
            if node.id not in _ALLOWED_NAMES or node.id in ("x", "y", "t"):
                raise ToolError(f"表达式中的名称不支持：{node.id}")
        elif isinstance(node, (ast.Call, ast.Attribute, ast.Lambda, ast.Subscript, ast.Compare, ast.BoolOp)):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in SAFE_FUNCS:
                continue
            if isinstance(node, ast.Compare):
                continue
            raise ToolError(f"表达式只支持四则运算和常见数学函数：{expr}")
        elif not isinstance(node, (ast.Expression, ast.BinOp, ast.UnaryOp, ast.Constant, ast.Add, ast.Sub,
                                   ast.Mult, ast.Div, ast.Mod, ast.Pow, ast.USub, ast.UAdd, ast.Load,
                                   ast.Tuple, ast.Compare, ast.Gt, ast.Lt, ast.GtE, ast.LtE, ast.Eq, ast.NotEq,
                                   ast.arguments, ast.FunctionDef, ast.Return, ast.keyword)):
            if isinstance(node, ast.Call):
                continue
            raise ToolError(f"表达式包含不支持的语法：{expr}")
    code = compile(tree, "<expr>", "eval")

    def fn(x: float) -> float:
        ns = dict(SAFE_FUNCS)
        ns["x"] = x
        v = eval(code, {"__builtins__": {}}, ns)  # noqa: S307 - validated AST
        if isinstance(v, bool):
            raise ValueError("not numeric")
        return float(v)

    return fn


def color_of(c: Any, default: str = "blue") -> str:
    s = str(c or default).strip()
    if s in COLORS:
        return COLORS[s]
    if re.match(r"^#[0-9a-fA-F]{3,8}$", s):
        return s
    return COLORS.get(default, "#2563eb")


def dash_of(d: Any) -> str:
    s = str(d or "solid").strip()
    return DASH.get(s, s if re.match(r"^[\d. ]+$", s) else "")


def esc(s: Any) -> str:
    return html.escape(str(s), quote=True)


def math_label(text: Any) -> str:
    """Escape and convert a small LaTeX-ish label (sub/superscripts, \\le, \\to, Greek) to SVG tspans."""
    s = str(text if text is not None else "")
    for cmd, rep in MATH_SYMBOLS:
        s = s.replace(cmd, rep)
    s = s.replace("\\{", "{").replace("\\}", "}")
    out: list[str] = []
    i = 0
    n = len(s)

    def emit_plain(t: str):
        if t:
            out.append(esc(t))

    while i < n:
        c = s[i]
        if c in "_^" and i + 1 < n:
            # read group
            if s[i + 1] == "{":
                depth = 1
                j = i + 2
                while j < n:
                    if s[j] == "{":
                        depth += 1
                    elif s[j] == "}":
                        depth -= 1
                        if depth == 0:
                            break
                    j += 1
                content = s[i + 2:j]
                i = j + 1
            else:
                content = s[i + 1]
                i += 2
            dy = -0.42 if c == "^" else 0.28
            out.append(f'<tspan dy="{dy}em" font-size="72%">{esc(content)}</tspan><tspan dy="{-dy}em" font-size="100%">&#8203;</tspan>')
        elif c == "{" and i + 1 < n and s[i + 1] == "}":
            i += 2
        elif c == "\\":
            # unknown command: drop backslash
            i += 1
        else:
            j = i
            while j < n and s[j] not in "_^\\":
                j += 1
            emit_plain(s[i:j])
            i = j
    return "".join(out)


def fmt_num(v: float) -> str:
    if abs(v - round(v)) < 1e-9:
        return str(int(round(v)))
    s = f"{v:.4f}".rstrip("0").rstrip(".")
    return s


def nice_step(span: float) -> float:
    raw = span / 8.0
    if raw <= 0:
        return 1.0
    mag = 10 ** math.floor(math.log10(raw))
    for m in (1, 2, 2.5, 5, 10):
        if raw <= m * mag:
            return m * mag
    return 10 * mag


def arrow_head(x1: float, y1: float, x2: float, y2: float, color: str, size: float = 9.0) -> str:
    ang = math.atan2(y2 - y1, x2 - x1)
    a1 = ang + math.pi - 0.42
    a2 = ang + math.pi + 0.42
    p1 = (x2 + size * math.cos(a1), y2 + size * math.sin(a1))
    p2 = (x2 + size * math.cos(a2), y2 + size * math.sin(a2))
    return f'<path d="M{x2:.1f} {y2:.1f} L{p1[0]:.1f} {p1[1]:.1f} L{p2[0]:.1f} {p2[1]:.1f} Z" fill="{color}"/>'


class PanelRenderer:
    def __init__(self, panel: dict, spec: dict, warnings: list[str]):
        self.p = panel or {}
        self.spec = spec
        self.warnings = warnings
        self.font = float(spec.get("fontSize") or 14)
        self.font = min(32, max(8, self.font))
        self.w = int(spec.get("panelWidth") or 520)
        self.w = min(1200, max(160, self.w))
        xr = self.p.get("xRange") or [-5, 5]
        yr = self.p.get("yRange") or [-4, 4]
        self.x0, self.x1 = float(xr[0]), float(xr[1])
        if self.x1 <= self.x0:
            raise ToolError("xRange 需满足 左 < 右")
        self.y0, self.y1 = float(yr[0]), float(yr[1])
        if self.y1 <= self.y0:
            raise ToolError("yRange 需满足 下 < 上")
        hr = float(self.p.get("heightRatio") or 0.72)
        hr = min(2.0, max(0.25, hr))
        self.ml, self.mr, self.mt, self.mb = 50, 24, 44, 44
        self.pw = self.w - self.ml - self.mr
        self.ph = max(60.0, self.pw * hr)
        if self.p.get("equalAspect"):
            self.ph = max(40.0, min(900.0, self.pw * (self.y1 - self.y0) / (self.x1 - self.x0)))
        self.mt = 44
        self.h = int(round(self.mt + self.ph + self.mb))
        self.defs: list[str] = []
        self.clip_id = f"clip{abs(hash((self.x0, self.x1, self.y0, self.y1, self.w))) % 100000}"
        self.style = self.p.get("axisStyle") or "cross"
        if self.style not in ("cross", "box"):
            self.style = "cross"

    # coordinate transforms
    def X(self, x: float) -> float:
        return self.ml + (x - self.x0) / (self.x1 - self.x0) * self.pw

    def Y(self, y: float) -> float:
        return self.mt + (self.y1 - y) / (self.y1 - self.y0) * self.ph

    def PX(self, px: float) -> float:
        return self.x0 + (px - self.ml) / self.pw * (self.x1 - self.x0)

    def PY(self, py: float) -> float:
        return self.y1 - (py - self.mt) / self.ph * (self.y1 - self.y0)

    def ticks(self, axis: str) -> list[tuple[float, str]]:
        p = self.p
        lo, hi = (self.x0, self.x1) if axis == "x" else (self.y0, self.y1)
        custom = p.get("xTicks" if axis == "x" else "yTicks")
        if custom:
            out = []
            for t in custom:
                try:
                    fx = compile_expr(str(t))
                    out.append((fx(0), str(t)))
                except Exception:
                    continue
            return out
        step_raw = p.get(f"{axis}TickStep")
        step = float(step_raw) if step_raw not in (None, "", 0) else nice_step(hi - lo)
        if step <= 0:
            step = nice_step(hi - lo)
        start = math.ceil(lo / step - 1e-9) * step
        out = []
        v = start
        guard = 0
        while v <= hi + 1e-9 and guard < 60:
            label = fmt_num(v)
            if abs(v) < 1e-9:
                label = "0"
            out.append((v, label))
            v += step
            guard += 1
        return out

    def render(self) -> str:
        parts: list[str] = []
        W, H = self.w, self.h
        parts.append(f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" font-family="-apple-system, \'PingFang SC\', \'Microsoft YaHei\', \'Noto Sans SC\', sans-serif">')
        parts.append(f'<rect x="0" y="0" width="{W}" height="{H}" rx="10" fill="#ffffff"/>')
        if self.p.get("title"):
            parts.append(f'<text x="{W / 2:.1f}" y="24" text-anchor="middle" font-size="{self.font + 2}" font-weight="600" fill="#111827">{math_label(self.p.get("title"))}</text>')
        parts.append(self._axes())
        body: list[str] = []
        for item in self.p.get("items") or []:
            try:
                body.append(self._item(item))
            except ToolError as e:
                self.warnings.append(f"绘图对象被跳过：{e.message}")
            except Exception as e:  # noqa: BLE001
                self.warnings.append(f"绘图对象绘制失败：{type(e).__name__}: {e}")
        parts.append(f'<clipPath id="{self.clip_id}"><rect x="{self.ml}" y="{self.mt}" width="{self.pw:.1f}" height="{self.ph:.1f}"/></clipPath>')
        parts.append(f'<g clip-path="url(#{self.clip_id})">' + "".join(body) + "</g>")
        parts.append("</svg>")
        return "".join(parts)

    # ---- axes, grid, ticks ----
    def _axes(self) -> str:
        out: list[str] = []
        f = self.font
        if self.style == "box":
            for (v, label) in self.ticks("x"):
                px = self.X(v)
                out.append(f'<line x1="{px:.1f}" y1="{self.mt + self.ph:.1f}" x2="{px:.1f}" y2="{self.mt + self.ph - 5:.1f}" stroke="#9ca3af" stroke-width="1"/>')
                out.append(f'<text x="{px:.1f}" y="{self.mt + self.ph + f + 4:.1f}" text-anchor="middle" font-size="{f - 1}" fill="#4b5563">{math_label(label)}</text>')
            for (v, label) in self.ticks("y"):
                py = self.Y(v)
                out.append(f'<line x1="{self.ml:.1f}" y1="{py:.1f}" x2="{self.ml + 5:.1f}" y2="{py:.1f}" stroke="#9ca3af" stroke-width="1"/>')
                out.append(f'<text x="{self.ml - 7:.1f}" y="{py + f * 0.36:.1f}" text-anchor="end" font-size="{f - 1}" fill="#4b5563">{math_label(label)}</text>')
            out.append(f'<rect x="{self.ml}" y="{self.mt}" width="{self.pw:.1f}" height="{self.ph:.1f}" fill="none" stroke="#374151" stroke-width="1.4"/>')
            ax_px = self.X(self._clamp0x())
            ax_py = self.Y(self._clamp0y())
        else:
            # cross axes through origin
            ax_py = self.Y(self._clamp0y())
            ax_px = self.X(self._clamp0x())
            # grid before axes? grid drawn first in item layer order; here after is fine (light)
            for (v, label) in self.ticks("x"):
                px = self.X(v)
                out.append(f'<line x1="{px:.1f}" y1="{ax_py - 4:.1f}" x2="{px:.1f}" y2="{ax_py + 4:.1f}" stroke="#374151" stroke-width="1.2"/>')
                ty = ax_py + f + 5 if self.Y(self.y0) - ax_py > f + 12 else ax_py - f
                out.append(f'<text x="{px:.1f}" y="{ty:.1f}" text-anchor="middle" font-size="{f - 1}" fill="#374151">{math_label(label)}</text>')
            for (v, label) in self.ticks("y"):
                py = self.Y(v)
                out.append(f'<line x1="{ax_px - 4:.1f}" y1="{py:.1f}" x2="{ax_px + 4:.1f}" y2="{py:.1f}" stroke="#374151" stroke-width="1.2"/>')
                tx = ax_px - 8 if ax_px - self.ml > 40 else ax_px + 8
                anchor = "end" if ax_px - self.ml > 40 else "start"
                out.append(f'<text x="{tx:.1f}" y="{py + f * 0.36:.1f}" text-anchor="{anchor}" font-size="{f - 1}" fill="#374151">{math_label(label)}</text>')
            x_end = self.ml + self.pw
            y_top = self.mt
            out.append(f'<line x1="{self.ml:.1f}" y1="{ax_py:.1f}" x2="{x_end:.1f}" y2="{ax_py:.1f}" stroke="#374151" stroke-width="1.5"/>')
            out.append(arrow_head(x_end - 12, ax_py, x_end, ax_py, "#374151"))
            out.append(f'<text x="{x_end - 2:.1f}" y="{ax_py - 9:.1f}" text-anchor="end" font-size="{f}" font-style="italic" fill="#374151">{esc(self.p.get("xLabel") or "x")}</text>')
            out.append(f'<line x1="{ax_px:.1f}" y1="{self.mt + self.ph:.1f}" x2="{ax_px:.1f}" y2="{y_top:.1f}" stroke="#374151" stroke-width="1.5"/>')
            out.append(arrow_head(ax_px, y_top + 12, ax_px, y_top, "#374151"))
            out.append(f'<text x="{ax_px + 8:.1f}" y="{y_top + 12:.1f}" font-size="{f}" font-style="italic" fill="#374151">{esc(self.p.get("yLabel") or "y")}</text>')
            if self.p.get("grid"):
                for (v, _l) in self.ticks("x"):
                    px = self.X(v)
                    out.append(f'<line x1="{px:.1f}" y1="{self.mt:.1f}" x2="{px:.1f}" y2="{self.mt + self.ph:.1f}" stroke="#e5e7eb" stroke-width="1"/>')
                for (v, _l) in self.ticks("y"):
                    py = self.Y(v)
                    out.append(f'<line x1="{self.ml:.1f}" y1="{py:.1f}" x2="{self.ml + self.pw:.1f}" y2="{py:.1f}" stroke="#e5e7eb" stroke-width="1"/>')
        if self.style == "box":
            if self.p.get("xLabel"):
                out.append(f'<text x="{self.ml + self.pw / 2:.1f}" y="{self.h - 8:.1f}" text-anchor="middle" font-size="{f}" fill="#374151">{math_label(self.p.get("xLabel"))}</text>')
            if self.p.get("yLabel"):
                out.append(f'<text x="16" y="{self.mt + self.ph / 2:.1f}" text-anchor="middle" font-size="{f}" fill="#374151" transform="rotate(-90 16 {self.mt + self.ph / 2:.1f})">{math_label(self.p.get("yLabel"))}</text>')
            if self.p.get("grid"):
                for (v, _l) in self.ticks("x"):
                    px = self.X(v)
                    out.append(f'<line x1="{px:.1f}" y1="{self.mt:.1f}" x2="{px:.1f}" y2="{self.mt + self.ph:.1f}" stroke="#e5e7eb" stroke-width="1"/>')
                for (v, _l) in self.ticks("y"):
                    py = self.Y(v)
                    out.append(f'<line x1="{self.ml:.1f}" y1="{py:.1f}" x2="{self.ml + self.pw:.1f}" y2="{py:.1f}" stroke="#e5e7eb" stroke-width="1"/>')
        return "".join(out)

    def _clamp0x(self) -> float:
        return min(max(0.0, self.x0), self.x1)

    def _clamp0y(self) -> float:
        return min(max(0.0, self.y0), self.y1)

    def _label_pos(self, x: float, y: float, text: Any, color: str, pos: str = "auto", size: Optional[float] = None, halo: bool = True) -> str:
        f = size or self.font
        dx, dy, anchor = 6.0, -8.0, "start"
        pos = pos or "auto"
        if pos == "below":
            dy = f + 2
            anchor = "middle"
            dx = 0
        elif pos == "above":
            dy = -8
            anchor = "middle"
            dx = 0
        elif pos == "left":
            dx, dy, anchor = -8.0, f * 0.3, "end"
        elif pos == "right":
            dx, dy, anchor = 8.0, f * 0.3, "start"
        elif pos == "above-left":
            dx, dy, anchor = -6.0, -8.0, "end"
        elif pos == "above-right":
            dx, dy, anchor = 6.0, -8.0, "start"
        elif pos == "below-left":
            dx, dy, anchor = -6.0, f + 2, "end"
        elif pos == "below-right":
            dx, dy, anchor = 6.0, f + 2, "start"
        if halo:
            return (f'<text x="{x + dx:.1f}" y="{y + dy:.1f}" text-anchor="{anchor}" font-size="{f}" fill="{color}" '
                    f'stroke="#ffffff" stroke-width="4" stroke-linejoin="round" paint-order="stroke" style="paint-order: stroke">{math_label(text)}</text>')
        return f'<text x="{x + dx:.1f}" y="{y + dy:.1f}" text-anchor="{anchor}" font-size="{f}" fill="{color}">{math_label(text)}</text>'

    def _item(self, item: dict) -> str:
        if not isinstance(item, dict):
            raise ToolError("绘图对象必须是 JSON 对象")
        t = item.get("type")
        fn = getattr(self, f"_item_{t}", None) if t else None
        if fn is None:
            raise ToolError(f"不支持的绘图对象类型：{t}")
        return fn(item) or ""

    # ---- shapes ----
    def _item_function(self, it: dict) -> str:
        f = compile_expr(it.get("expr"))
        dom = it.get("domain") or [self.x0, self.x1]
        a, b = float(dom[0]), float(dom[1])
        a = max(a, self.x0)
        b = min(b, self.x1)
        if b <= a:
            b = self.x1
            a = self.x0
        N = 480
        color = color_of(it.get("color"), "blue")
        width = min(12.0, max(0.2, float(it.get("width") or 2.2)))
        dash = dash_of(it.get("dash"))
        ys = []
        for i in range(N + 1):
            x = a + (b - a) * i / N
            try:
                y = f(x)
                if not math.isfinite(y):
                    y = None
            except Exception:
                y = None
            ys.append((x, y))
        span = self.y1 - self.y0
        path_parts: list[str] = []
        cur: list[str] = []
        prev_y: Optional[float] = None
        for (x, y) in ys:
            if y is None or y > self.y1 + span * 30 or y < self.y0 - span * 30:
                if len(cur) > 1:
                    path_parts.append("M" + " L".join(cur))
                cur = []
                prev_y = None
                continue
            if prev_y is not None and abs(y - prev_y) > span * 8:
                if len(cur) > 1:
                    path_parts.append("M" + " L".join(cur))
                cur = []
            cur.append(f"{self.X(x):.1f} {self.Y(max(min(y, self.y1 + span * 30), self.y0 - span * 30)):.1f}")
            prev_y = y
        if len(cur) > 1:
            path_parts.append("M" + " L".join(cur))
        d = " ".join(path_parts)
        out = f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round"' + (f' stroke-dasharray="{dash}"' if dash else "") + "/>"
        if it.get("label"):
            la = it.get("labelAt")
            lx = float(la) if la is not None else a + (b - a) * 0.72
            lx = max(a, min(b, lx))
            try:
                ly = f(lx)
            except Exception:
                ly = None
            if ly is not None and math.isfinite(ly) and self.y0 - 1 <= ly <= self.y1 + 1:
                out += self._label_pos(self.X(lx), self.Y(ly), it.get("label"), color, it.get("labelPos") or "auto")
            else:
                out += self._label_pos(self.X(lx), self.mt + 16 if (ly or 0) > self.y1 else self.mt + self.ph - 8, it.get("label"), color, it.get("labelPos") or "auto")
        return out

    def _line_pts(self, it: dict, xa: float, xb: float) -> Optional[tuple[tuple[float, float], tuple[float, float]]]:
        if it.get("x") is not None and not it.get("slope") and not it.get("through") and it.get("intercept") is None:
            xv = float(it["x"])
            return ((xv, self.y0), (xv, self.y1))
        m: Optional[float] = None
        b: Optional[float] = None
        if it.get("slope") is not None and it.get("intercept") is not None:
            m, b = float(it["slope"]), float(it["intercept"])
        elif it.get("point") and it.get("slope") is not None:
            (px, py) = it["point"]
            m = float(it["slope"])
            b = float(py) - m * float(px)
        elif it.get("through") and len(it["through"]) >= 2:
            (x1, y1), (x2, y2) = it["through"][0], it["through"][1]
            if abs(float(x2) - float(x1)) < 1e-12:
                return ((float(x1), self.y0), (float(x1), self.y1))
            m = (float(y2) - float(y1)) / (float(x2) - float(x1))
            b = float(y1) - m * float(x1)
        if m is None or b is None:
            raise ToolError("line 需要 slope+intercept、point+slope、through 或 x")
        return ((xa, m * xa + b), (xb, m * xb + b))

    def _item_line(self, it: dict) -> str:
        color = color_of(it.get("color"), "blue")
        width = min(12.0, max(0.2, float(it.get("width") or 2.2)))
        dash = dash_of(it.get("dash"))
        (xa, ya), (xb, yb) = self._line_pts(it, self.x0, self.x1)
        # extend vertically across yRange when steep
        x0, y0 = self.X(xa), self.Y(ya)
        x1, y1 = self.X(xb), self.Y(yb)
        out = f'<line x1="{x0:.1f}" y1="{y0:.1f}" x2="{x1:.1f}" y2="{y1:.1f}" stroke="{color}" stroke-width="{width}" stroke-linecap="round"' + (f' stroke-dasharray="{dash}"' if dash else "") + "/>"
        if it.get("label"):
            lx = self.x0 + (self.x1 - self.x0) * 0.72
            if abs(xb - xa) > 1e-9:
                ly = ya + (yb - ya) * (lx - xa) / (xb - xa)
            else:
                lx, ly = xa, self.y0 + (self.y1 - self.y0) * 0.75
            out += self._label_pos(self.X(lx), self.Y(ly), it.get("label"), color, it.get("labelPos") or "auto")
        return out

    def _pt(self, pt: Any) -> tuple[float, float]:
        if not isinstance(pt, (list, tuple)) or len(pt) < 2:
            raise ToolError("坐标点格式应为 [x, y]")
        return float(pt[0]), float(pt[1])

    def _seg_style(self, it: dict, default_width: float = 2.0) -> tuple[str, float, str]:
        return (
            color_of(it.get("color"), "blue"),
            min(12.0, max(0.2, float(it.get("width") or default_width))),
            dash_of(it.get("dash")),
        )

    def _item_segment(self, it: dict) -> str:
        color, width, dash = self._seg_style(it)
        (ax, ay), (bx, by) = self._pt(it.get("from")), self._pt(it.get("to"))
        p1, p2 = (self.X(ax), self.Y(ay)), (self.X(bx), self.Y(by))
        out = f'<line x1="{p1[0]:.1f}" y1="{p1[1]:.1f}" x2="{p2[0]:.1f}" y2="{p2[1]:.1f}" stroke="{color}" stroke-width="{width}" stroke-linecap="round"' + (f' stroke-dasharray="{dash}"' if dash else "") + "/>"
        if it.get("label"):
            mx, my = (p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2
            out += self._label_pos(mx, my, it.get("label"), color, it.get("labelPos") or "above")
        return out

    def _item_ray(self, it: dict) -> str:
        color, width, dash = self._seg_style(it)
        (ax, ay), (bx, by) = self._pt(it.get("from")), self._pt(it.get("through"))
        dx, dy = bx - ax, by - ay
        if abs(dx) < 1e-12 and abs(dy) < 1e-12:
            raise ToolError("ray 的 from 与 through 不能相同")
        # extend far in data space
        k = 0.0
        # find k such that point (ax + k*dx, ay + k*dy) leaves the plot
        if abs(dx) >= abs(dy):
            k = (self.x1 - ax) / dx if dx > 0 else (self.x0 - ax) / dx
        else:
            k = (self.y1 - ay) / dy if dy > 0 else (self.y0 - ay) / dy
        if k < 1:
            k = 1
        ex, ey = ax + k * dx, ay + k * dy
        p1, p2 = (self.X(ax), self.Y(ay)), (self.X(ex), self.Y(ey))
        out = f'<line x1="{p1[0]:.1f}" y1="{p1[1]:.1f}" x2="{p2[0]:.1f}" y2="{p2[1]:.1f}" stroke="{color}" stroke-width="{width}" stroke-linecap="round"' + (f' stroke-dasharray="{dash}"' if dash else "") + "/>"
        out += arrow_head(p1[0], p1[1], p2[0], p2[1], color)
        if it.get("label"):
            mx, my = (p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2
            out += self._label_pos(mx, my, it.get("label"), color, it.get("labelPos") or "above")
        return out

    def _item_arrow(self, it: dict) -> str:
        color, width, dash = self._seg_style(it)
        (ax, ay), (bx, by) = self._pt(it.get("from")), self._pt(it.get("to"))
        p1, p2 = (self.X(ax), self.Y(ay)), (self.X(bx), self.Y(by))
        out = f'<line x1="{p1[0]:.1f}" y1="{p1[1]:.1f}" x2="{p2[0]:.1f}" y2="{p2[1]:.1f}" stroke="{color}" stroke-width="{width}" stroke-linecap="round"' + (f' stroke-dasharray="{dash}"' if dash else "") + "/>"
        out += arrow_head(p1[0], p1[1], p2[0], p2[1], color, size=8 + width * 1.5)
        if it.get("label"):
            mx, my = (self.X((ax + bx) / 2), self.Y((ay + by) / 2))
            out += self._label_pos(mx, my, it.get("label"), color, it.get("labelPos") or "above")
        return out

    def _item_polyline(self, it: dict) -> str:
        color, width, dash = self._seg_style(it)
        pts = [self._pt(p) for p in (it.get("points") or [])]
        if len(pts) < 2:
            raise ToolError("polyline 至少需要 2 个点")
        pix = [(self.X(x), self.Y(y)) for (x, y) in pts]
        out: list[str] = []
        closed = bool(it.get("closed"))
        d = "M" + " L".join(f"{px:.1f} {py:.1f}" for px, py in pix)
        if closed:
            out.append(f'<path d="{d} Z" fill="none" stroke="{color}" stroke-width="{width}" stroke-linejoin="round"' + (f' stroke-dasharray="{dash}"' if dash else "") + "/>")
        else:
            out.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round"' + (f' stroke-dasharray="{dash}"' if dash else "") + "/>")
        segs = list(zip(pix, pix[1:]))
        if closed:
            segs.append((pix[-1], pix[0]))
        if it.get("arrows"):
            for (p1, p2) in segs:
                out.append(arrow_head(p1[0], p1[1], p2[0], p2[1], color, size=8))
        if it.get("markers"):
            for (px, py) in pix:
                out.append(f'<circle cx="{px:.1f}" cy="{py:.1f}" r="3.4" fill="{color}"/>')
        if it.get("label"):
            lx, ly = pix[-1]
            out.append(self._label_pos(lx, ly, it.get("label"), color, it.get("labelPos") or "auto"))
        return "".join(out)

    def _item_cobweb(self, it: dict) -> str:
        f = compile_expr(it.get("expr"))
        x0 = float(it.get("x0") or 0.2)
        steps = int(it.get("steps") or 6)
        steps = max(1, min(60, steps))
        from_axis = it.get("fromAxis") or "x"
        color = color_of(it.get("color"), "red")
        curve_color = color_of(it.get("curveColor"), "blue")
        point_color = color_of(it.get("pointColor"), "red")
        width = min(12.0, max(0.2, float(it.get("width") or 1.8)))
        out: list[str] = []
        if it.get("showCurve", True):
            cur = self._item_function({"expr": it.get("expr"), "color": curve_color, "width": 2.2, "label": it.get("curveLabel")})
            out.append(cur)
        if it.get("showDiagonal", True):
            dcol = "#6b7280"
            out.append(self._item_line({"slope": 1, "intercept": 0, "color": dcol, "width": 1.4, "dash": "dashed", "label": it.get("diagonalLabel") or "y = x"}))
        pts: list[tuple[float, float]] = []
        x = x0
        try:
            y = f(x)
        except Exception as e:
            raise ToolError(f"蛛网图迭代失败：{e}")
        pts.append((x, 0.0 if from_axis == "x" else x))
        for i in range(steps):
            if not math.isfinite(y):
                break
            pts.append((x, y))
            pts.append((y, y))
            x = y
            try:
                y = f(x)
            except Exception:
                break
        pix = [(self.X(px), self.Y(py)) for (px, py) in pts]
        d = "M" + " L".join(f"{px:.1f} {py:.1f}" for px, py in pix)
        out.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{width}" stroke-linejoin="round"/>')
        if it.get("arrows"):
            for i in range(0, len(pix) - 1, 1):
                out.append(arrow_head(pix[i][0], pix[i][1], pix[i + 1][0], pix[i + 1][1], color, size=7))
        if it.get("points"):
            for (px, py) in pix[1:]:
                out.append(f'<circle cx="{px:.1f}" cy="{py:.1f}" r="3.2" fill="{point_color}"/>')
        lc = int(it.get("labelCount") or 0)
        if lc > 0:
            prefix = str(it.get("labelPrefix") if it.get("labelPrefix") is not None else "a_")
            # label a_0 at start, a_1.. on curve points
            if pts:
                sx, sy = pts[0][0], pts[0][1]
                out.append(self._label_pos(self.X(sx), self.Y(sy), f"{prefix}0", point_color, "below-left"))
            k = 1
            for i in range(0, min(lc, len(pts) // 2)):
                px, py = pts[2 * i]
                out.append(self._label_pos(self.X(px), self.Y(py), f"{prefix}{k}", point_color, "above-right"))
                k += 1
        return "".join(out)

    def _item_point(self, it: dict) -> str:
        x, y = self._pt(it.get("at"))
        px, py = self.X(x), self.Y(y)
        color = color_of(it.get("color"), "red")
        size = min(12.0, max(1.0, float(it.get("size") or 4.2)))
        marker = it.get("marker") or "circle"
        hollow = bool(it.get("hollow"))
        out: list[str] = []
        project = it.get("project") or "none"
        if project in ("x", "both"):
            out.append(f'<line x1="{px:.1f}" y1="{py:.1f}" x2="{px:.1f}" y2="{self.Y(self._clamp0y()):.1f}" stroke="{color}" stroke-width="1.2" stroke-dasharray="4 3" opacity="0.75"/>')
            if it.get("xMark"):
                out.append(self._label_pos(px, self.Y(self._clamp0y()), it.get("xMark"), color, "below"))
        if project in ("y", "both"):
            out.append(f'<line x1="{px:.1f}" y1="{py:.1f}" x2="{self.X(self._clamp0x()):.1f}" y2="{py:.1f}" stroke="{color}" stroke-width="1.2" stroke-dasharray="4 3" opacity="0.75"/>')
            if it.get("yMark"):
                out.append(self._label_pos(self.X(self._clamp0x()), py, it.get("yMark"), color, "left"))
        if marker == "square":
            s = size
            out.append(f'<rect x="{px - s:.1f}" y="{py - s:.1f}" width="{s * 2:.1f}" height="{s * 2:.1f}" fill="{"none" if hollow else color}" stroke="{color}" stroke-width="1.8"/>')
        elif marker == "cross":
            s = size
            out.append(f'<path d="M{px - s:.1f} {py - s:.1f} L{px + s:.1f} {py + s:.1f} M{px - s:.1f} {py + s:.1f} L{px + s:.1f} {py - s:.1f}" stroke="{color}" stroke-width="2" stroke-linecap="round"/>')
        else:
            out.append(f'<circle cx="{px:.1f}" cy="{py:.1f}" r="{size:.1f}" fill="{"#ffffff" if hollow else color}" stroke="{color}" stroke-width="2"/>')
        if it.get("label"):
            out.append(self._label_pos(px, py, it.get("label"), color, it.get("labelPos") or "above-right"))
        return "".join(out)

    def _item_region(self, it: dict) -> str:
        color = color_of(it.get("color"), "blue")
        op = min(1.0, max(0.0, float(it.get("opacity") if it.get("opacity") is not None else 0.16)))
        pts: list[tuple[float, float]] = []
        if it.get("points"):
            pts = [self._pt(p) for p in it["points"]]
        else:
            upper = compile_expr(it.get("upper"))
            lower = compile_expr(it.get("lower")) if it.get("lower") else None
            a = float(it.get("from") if it.get("from") is not None else self.x0)
            b = float(it.get("to") if it.get("to") is not None else self.x1)
            if b <= a:
                raise ToolError("region 的 from 需小于 to")
            N = 96
            top: list[tuple[float, float]] = []
            bot: list[tuple[float, float]] = []
            for i in range(N + 1):
                x = a + (b - a) * i / N
                try:
                    u = upper(x)
                except Exception:
                    u = 0.0
                if lower is not None:
                    try:
                        l = lower(x)
                    except Exception:
                        l = 0.0
                else:
                    l = self.y0
                if not (math.isfinite(u) and math.isfinite(l)):
                    continue
                top.append((x, u))
                bot.append((x, l))
            if len(top) < 2:
                raise ToolError("region 表达式在范围内无法求值")
            pts = top + bot[::-1]
        pix = [(self.X(x), self.Y(y)) for (x, y) in pts]
        d = "M" + " L".join(f"{px:.1f} {py:.1f}" for px, py in pix) + " Z"
        out = f'<path d="{d}" fill="{color}" fill-opacity="{op}"' + (f' stroke="{color}" stroke-width="1.4"' if it.get("outline") else ' stroke="none"') + "/>"
        if it.get("label"):
            lx = it.get("labelAt")
            if lx is not None:
                try:
                    ux = compile_expr(it.get("upper"))(float(lx)) if it.get("upper") else None
                except Exception:
                    ux = None
                if ux is not None:
                    out += self._label_pos(self.X(float(lx)), self.Y(ux), it.get("label"), color, "above", halo=True)
                else:
                    out += self._label_pos(self.X(float(lx)), self.mt + 20, it.get("label"), color, "auto")
            else:
                cx = sum(px for px, _ in pix) / len(pix)
                cy = sum(py for _, py in pix) / len(pix)
                out += self._label_pos(cx, cy, it.get("label"), color, "auto")
        return out

    def _item_text(self, it: dict) -> str:
        x, y = self._pt(it.get("at"))
        px, py = self.X(x), self.Y(y)
        color = color_of(it.get("color"), "black")
        size = min(40.0, max(6.0, float(it.get("size") or self.font)))
        anchor = it.get("anchor") or "start"
        halo = it.get("halo", False)
        base = f'x="{px:.1f}" y="{py:.1f}" text-anchor="{esc(anchor)}" font-size="{size}" fill="{color}"'
        if halo:
            base += ' stroke="#ffffff" stroke-width="4" stroke-linejoin="round" style="paint-order: stroke"'
        return f"<text {base}>{math_label(it.get('text'))}</text>"

    def _item_bubble(self, it: dict) -> str:
        targets = [self._pt(p) for p in (it.get("targets") or [])]
        if not targets:
            raise ToolError("bubble 需要 targets（至少一个指向点）")
        color = color_of(it.get("color"), "gray")
        size = min(40.0, max(6.0, float(it.get("size") or self.font - 1)))
        text = str(it.get("text") or "")
        tpix = [(self.X(x), self.Y(y)) for (x, y) in targets]
        if it.get("at"):
            ax, ay = self._pt(it.get("at"))
            cx, cy = self.X(ax), self.Y(ay)
        else:
            tx, ty = tpix[0]
            cx = min(max(tx - 60, self.ml + 70), self.ml + self.pw - 70)
            cy = max(ty - 54, self.mt + 22)
        # bubble width estimate
        wchars = 0.0
        for ch in text:
            wchars += 1.0 if ord(ch) > 0x2E7F else 0.58
        bw = max(46.0, wchars * size + 22.0)
        bh = size + 16.0
        rx0 = min(max(cx - bw / 2, self.ml + 2), self.ml + self.pw - bw - 2)
        ry0 = min(max(cy - bh / 2, self.mt + 2), self.mt + self.ph - bh - 2)
        out: list[str] = []
        # arrows toward targets (draw first so bubble covers tails)
        for (tx, ty) in tpix:
            # point from bubble center toward target, start at box boundary
            bcx, bcy = rx0 + bw / 2, ry0 + bh / 2
            dx, dy = tx - bcx, ty - bcy
            dist = math.hypot(dx, dy) or 1.0
            sx = bcx + dx / dist * (bw / 2 - 2)
            sy = bcy + dy / dist * (bh / 2 - 2)
            out.append(f'<line x1="{sx:.1f}" y1="{sy:.1f}" x2="{tx:.1f}" y2="{ty:.1f}" stroke="{color}" stroke-width="1.6"/>')
            out.append(arrow_head(sx, sy, tx, ty, color, size=8))
        out.append(f'<rect x="{rx0:.1f}" y="{ry0:.1f}" width="{bw:.1f}" height="{bh:.1f}" rx="9" fill="#ffffff" stroke="{color}" stroke-width="1.6" filter="drop-shadow(0 2px 4px rgba(0,0,0,0.08))"/>')
        out.append(f'<text x="{rx0 + bw / 2:.1f}" y="{ry0 + bh / 2 + size * 0.36:.1f}" text-anchor="middle" font-size="{size}" fill="{color}">{math_label(text)}</text>')
        return "".join(out)


def render_spec(spec: dict, warnings: list[str]) -> tuple[str, int, int, int]:
    if not isinstance(spec, dict):
        raise ToolError("spec 必须是 JSON 对象")
    panels = spec.get("panels") or []
    if not panels or not isinstance(panels, list):
        raise ToolError("spec.panels 至少需要 1 个子图")
    if len(panels) > 8:
        raise ToolError("panels 最多 8 个")
    cols = int(spec.get("columns") or 1)
    cols = max(1, min(8, cols))
    font = float(spec.get("fontSize") or 14)
    font = min(32, max(8, font))
    rendered: list[tuple[str, PanelRenderer]] = []
    for idx, pnl in enumerate(panels):
        r = PanelRenderer(pnl or {}, spec, warnings)
        svg = r.render()
        rendered.append((svg, r))
    col_w = max(r.w for _, r in rendered)
    rows: list[list[tuple[str, PanelRenderer]]] = [rendered[i:i + cols] for i in range(0, len(rendered), cols)]
    gap_x, gap_y = 18, 14
    top_title = 34 if spec.get("title") else 0
    total_w = cols * col_w + (cols - 1) * gap_x + 16
    row_heights = [max(r.h for _, r in row) for row in rows]
    total_h = top_title + sum(row_heights) + gap_y * (len(rows) - 1) + 16
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{total_w}" height="{total_h}" viewBox="0 0 {total_w} {total_h}" font-family="-apple-system, \'PingFang SC\', \'Microsoft YaHei\', \'Noto Sans SC\', sans-serif">',
             f'<rect x="0" y="0" width="{total_w}" height="{total_h}" fill="#ffffff"/>']
    if spec.get("title"):
        parts.append(f'<text x="{total_w / 2:.1f}" y="{font + 12:.1f}" text-anchor="middle" font-size="{font + 7}" font-weight="700" fill="#111827">{math_label(spec.get("title"))}</text>')
    y = top_title + 8
    for row, rh in zip(rows, row_heights):
        x = 8
        for svg, r in row:
            inner = svg[svg.index(">") + 1:svg.rindex("</svg>")]
            parts.append(f'<g transform="translate({x},{y})">{inner}</g>')
            x += col_w + gap_x
        y += rh + gap_y
    parts.append("</svg>")
    svg_text = "".join(parts)
    return svg_text, total_w, total_h, len(rendered)


@register(
    "render_figure",
    "根据数学表达式和坐标绘制静态 SVG 数学插图（矢量、可打印、可嵌入 PDF）。spec 包含 title/columns/fontSize/panelWidth/panels；"
    "每 panel 含 title/axisStyle(cross|box)/equalAspect/grid/heightRatio/xRange/yRange/xLabel/yLabel/xTickStep/yTickStep/xTicks/yTicks/items。"
    "items 支持 11 种类型：function(expr,domain,color,dash,width,label,labelAt,labelPos)、line(slope+intercept | point+slope | through | x)、"
    "segment(from,to)、ray(from,through)、arrow(from,to)、polyline(points,closed,arrows,markers,label)、"
    "cobweb(expr,x0,steps,fromAxis,arrows,points,showCurve,showDiagonal,curveColor,curveLabel,diagonalLabel,pointColor,labelCount,labelPrefix)、"
    "point(at,label,color,size,marker=circle|square|cross,hollow,project=none|x|y|both,xMark,yMark,labelPos)、"
    "region(points | upper+lower+from+to, color, opacity, outline, label, labelAt)、text(at,text,anchor,color,size,halo)、bubble(text,targets,at,color,size)。"
    "颜色可用 blue/navy/red/teal/green/purple/orange/gray/black 或 #hex；dash 用 solid/dashed/dotted/dashdot。输出 SVG 文件并返回路径。"
    "注意：这是静态图，不支持拖动/动画（动态效果请用回复中的 ```visualize 代码块）；没有三维曲面接口；"
    "图形生成成功不代表数学内容正确，仍要检查表达式、坐标范围、标签重叠与箭头/气泡落点。",
    {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "SVG 输出路径，如 /output/figure.svg"},
            "spec": {
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "columns": {"type": "integer", "description": "1–8"},
                    "fontSize": {"type": "number"},
                    "panelWidth": {"type": "integer"},
                    "panels": {"type": "array", "items": {"type": "object"}},
                },
                "required": ["panels"],
            },
        },
        "required": ["spec"],
    },
    label=lambda a: "绘制数学图形",
)
def tool_render_figure(ctx: ToolContext, args: dict) -> str:
    spec = args.get("spec")
    if spec is None:
        raise ToolError("缺少 spec")
    if isinstance(spec, str):
        import json

        try:
            spec = json.loads(spec)
        except Exception:
            raise ToolError("spec 不是合法的 JSON")
    rel = ws.normalize_rel(str(args.get("path") or "/output/figure.svg"))
    if not rel:
        rel = "output/figure.svg"
    if not rel.lower().endswith(".svg"):
        rel += ".svg"
    warnings: list[str] = []
    svg, w, h, n = render_spec(spec, warnings)
    ws.write_text_file(ctx.username, rel, svg)
    lines = [f"SVG: /{rel}（{w}×{h}，{n} 个子图）", f"图形已保存到 /{rel}。可在回复里用 ![标题](/{rel}) 展示，或写进 Markdown 后用 export_document 导出 PDF。"]
    for wmsg in warnings[:10]:
        lines.append("注意：" + wmsg)
    return "\n".join(lines)
