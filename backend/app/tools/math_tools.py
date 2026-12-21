"""verify_math: exact rational / 64-digit precision verification of math expressions."""
import re
from fractions import Fraction
from typing import Any

from .context import ToolContext, ToolError, register


class ExactOnlyError(Exception):
    pass


class MathError(Exception):
    pass


TOKEN_RE = re.compile(
    r"\s*(?:(\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+)|([A-Za-z_][A-Za-z0-9_]*)|(==|!=|<=|>=|&&|\|\||->|[+\-*/^%?:(),<>!]))"
)


def tokenize(text: str) -> list[tuple[str, str]]:
    tokens: list[tuple[str, str]] = []
    pos = 0
    n = len(text)
    while pos < n:
        if text[pos].isspace():
            pos += 1
            continue
        m = TOKEN_RE.match(text, pos)
        if not m:
            raise MathError(f"无法识别的字符：{text[pos]!r}（位置 {pos + 1}）")
        if m.group(1) is not None:
            tokens.append(("num", m.group(1)))
        elif m.group(2) is not None:
            tokens.append(("id", m.group(2)))
        else:
            tokens.append(("op", m.group(3)))
        pos = m.end()
    tokens.append(("eof", ""))
    return tokens


class Parser:
    def __init__(self, text: str):
        self.tokens = tokenize(text)
        self.i = 0

    def peek(self) -> tuple[str, str]:
        return self.tokens[self.i]

    def next(self) -> tuple[str, str]:
        t = self.tokens[self.i]
        self.i += 1
        return t

    def expect_op(self, op: str) -> None:
        t = self.next()
        if t != ("op", op):
            raise MathError(f"语法错误：期望 {op}，得到 {t[1]!r}")

    def at_op(self, *ops: str) -> bool:
        kind, val = self.peek()
        return kind == "op" and val in ops

    def parse(self):
        node = self.parse_expr()
        if self.peek()[0] != "eof":
            raise MathError(f"表达式末尾有多余内容：{self.peek()[1]!r}")
        return node

    def parse_expr(self):
        return self.parse_ternary()

    def parse_ternary(self):
        cond = self.parse_or()
        if self.at_op("?"):
            self.next()
            a = self.parse_expr()
            self.expect_op(":")
            b = self.parse_expr()
            return ("cond", cond, a, b)
        return cond

    def parse_or(self):
        node = self.parse_and()
        while self.at_op("||"):
            self.next()
            node = ("bin", "||", node, self.parse_and())
        return node

    def parse_and(self):
        node = self.parse_cmp()
        while self.at_op("&&"):
            self.next()
            node = ("bin", "&&", node, self.parse_cmp())
        return node

    def parse_cmp(self):
        node = self.parse_add()
        while self.at_op("==", "!=", "<", "<=", ">", ">="):
            op = self.next()[1]
            node = ("bin", op, node, self.parse_add())
        return node

    def parse_add(self):
        node = self.parse_mul()
        while self.at_op("+", "-"):
            op = self.next()[1]
            node = ("bin", op, node, self.parse_mul())
        return node

    def parse_mul(self):
        node = self.parse_unary()
        while self.at_op("*", "/", "%"):
            op = self.next()[1]
            node = ("bin", op, node, self.parse_unary())
        return node

    def parse_unary(self):
        if self.at_op("-", "+", "!"):
            op = self.next()[1]
            return ("un", op, self.parse_unary())
        return self.parse_power()

    def parse_power(self):
        base = self.parse_atom()
        if self.at_op("^"):
            self.next()
            exp = self.parse_unary()
            return ("bin", "^", base, exp)
        return base

    def parse_atom(self):
        kind, val = self.peek()
        if kind == "num":
            self.next()
            from decimal import Decimal

            return ("num", Fraction(Decimal(val)))
        if kind == "id":
            self.next()
            low = val.lower()
            if low in ("true", "false"):
                return ("bool", low == "true")
            if self.at_op("("):
                return self.parse_call(val)
            return ("var", val)
        if self.at_op("("):
            self.next()
            node = self.parse_expr()
            self.expect_op(")")
            return node
        raise MathError(f"语法错误：意外的 {val!r}")

    def parse_call(self, name: str):
        self.expect_op("(")
        low = name.lower()
        if low in ("sumk", "prodk"):
            # sumk(k -> expr, lo, hi)
            vk, vname = self.next()
            if vk != "id":
                raise MathError(f"{name} 的第一个参数应为变量名，如 {name}(k -> 表达式, 1, n)")
            if not self.at_op("->"):
                raise MathError(f"{name} 需要 Lambda 箭头：{name}(k -> 表达式, 1, n)")
            self.next()
            body = self.parse_expr()
            self.expect_op(",")
            lo = self.parse_expr()
            self.expect_op(",")
            hi = self.parse_expr()
            self.expect_op(")")
            return (low, vname, body, lo, hi)
        args = []
        if not self.at_op(")"):
            args.append(self.parse_expr())
            while self.at_op(","):
                self.next()
                args.append(self.parse_expr())
        self.expect_op(")")
        return ("call", low, args)


# ---- evaluation -------------------------------------------------------------

def _to_mpf(v):
    import mpmath

    if isinstance(v, Fraction):
        return mpmath.mpf(v.numerator) / mpmath.mpf(v.denominator)
    if isinstance(v, bool):
        return mpmath.mpf(1 if v else 0)
    return v


def _is_int_val(v) -> bool:
    from fractions import Fraction as F

    if isinstance(v, F):
        return v.denominator == 1
    try:
        import mpmath

        return abs(v - mpmath.nint(v)) < mpmath.mpf("1e-30")
    except Exception:
        return False


def _as_int(v) -> int:
    from fractions import Fraction as F

    if isinstance(v, F):
        if v.denominator != 1:
            raise MathError(f"需要整数，得到分数 {v}")
        return int(v)
    return int(round(float(v)))


def _exact_nth_root(fr: Fraction, q: int) -> Fraction | None:
    """Return exact rational q-th root of Fraction if it exists."""
    if q == 0:
        return None

    def iroot(n: int, k: int) -> int | None:
        if n < 0:
            if k % 2 == 0:
                return None
            r = iroot(-n, k)
            return -r if r is not None else None
        lo, hi = 0, 1
        while hi ** k < n:
            hi *= 2
        while lo <= hi:
            mid = (lo + hi) // 2
            p = mid ** k
            if p == n:
                return mid
            if p < n:
                lo = mid + 1
            else:
                hi = mid - 1
        return None

    if q < 0:
        base = _exact_nth_root(fr, -q)
        if base is None or base == 0:
            return None
        return Fraction(1) / base
    num = iroot(fr.numerator, q)
    den = iroot(fr.denominator, q)
    if num is None or den is None:
        return None
    return Fraction(num, den)


class Evaluator:
    def __init__(self, funcs: dict[str, tuple[list[str], Any]], exact: bool):
        self.funcs = funcs
        self.exact = exact
        self.depth = 0
        self.memo: dict[tuple, Any] = {}
        self.steps = 0
        if not exact:
            import mpmath

            mpmath.mp.dps = 72

    def eval(self, node, env: dict) -> Any:
        self.steps += 1
        if self.steps > 4_000_000:
            raise MathError("计算量过大，已中止（可缩小验证范围）")
        kind = node[0]
        if kind == "num":
            return node[1] if self.exact else _to_mpf(node[1])
        if kind == "bool":
            return node[1]
        if kind == "var":
            name = node[1]
            if name in env:
                return env[name]
            if name.lower() == "pi":
                if self.exact:
                    raise ExactOnlyError("pi 不是有理数")
                import mpmath

                return mpmath.pi
            if name.lower() == "e":
                if self.exact:
                    raise ExactOnlyError("e 不是有理数")
                import mpmath

                return mpmath.e
            raise MathError(f"未定义的变量：{name}（可用 over 指定取值，或在 definitions 中定义）")
        if kind == "un":
            op = node[1]
            v = self.eval(node[2], env)
            if op == "-":
                return -v
            if op == "+":
                return v
            if op == "!":
                return not _truthy(v)
            raise MathError(f"未知一元运算符 {op}")
        if kind == "bin":
            op = node[1]
            if op == "&&":
                return _truthy(self.eval(node[2], env)) and _truthy(self.eval(node[3], env))
            if op == "||":
                return _truthy(self.eval(node[2], env)) or _truthy(self.eval(node[3], env))
            a = self.eval(node[2], env)
            b = self.eval(node[3], env)
            return self._binop(op, a, b)
        if kind == "cond":
            c = self.eval(node[1], env)
            return self.eval(node[2], env) if _truthy(c) else self.eval(node[3], env)
        if kind in ("sumk", "prodk"):
            _, vname, body, lo_n, hi_n = node
            lo = _as_int(self.eval(lo_n, env))
            hi = _as_int(self.eval(hi_n, env))
            if hi - lo > 200_000:
                raise MathError("求和/求积范围过大（超过 200000 项）")
            acc = None
            one = Fraction(1) if self.exact else None
            if self.exact:
                acc = Fraction(0) if kind == "sumk" else Fraction(1)
            else:
                import mpmath

                acc = mpmath.mpf(0) if kind == "sumk" else mpmath.mpf(1)
            new_env = dict(env)
            for i in range(lo, hi + 1):
                new_env[vname] = Fraction(i) if self.exact else _to_mpf(Fraction(i))
                v = self.eval(body, new_env)
                if not isinstance(v, bool):
                    acc = acc + v if kind == "sumk" else acc * v
                self.steps += 1
                if self.steps > 4_000_000:
                    raise MathError("计算量过大，已中止")
            return acc
        if kind == "call":
            return self._call(node[1], node[2], env)
        raise MathError(f"未知节点 {kind}")

    def _binop(self, op: str, a, b):
        if op in ("==", "!=", "<", "<=", ">", ">="):
            if isinstance(a, bool) or isinstance(b, bool):
                a = int(a) if isinstance(a, bool) else a
                b = int(b) if isinstance(b, bool) else b
            if self.exact:
                res = {
                    "==": a == b, "!=": a != b, "<": a < b,
                    "<=": a <= b, ">": a > b, ">=": a >= b,
                }[op]
                return res
            import mpmath

            diff = a - b
            eps = mpmath.mpf("1e-50") * (1 + abs(a) + abs(b))
            if op == "==":
                return abs(diff) <= eps
            if op == "!=":
                return abs(diff) > eps
            if op == "<":
                return diff < -eps
            if op == "<=":
                return diff <= eps
            if op == ">":
                return diff > eps
            if op == ">=":
                return diff >= -eps
        if op == "+":
            return a + b
        if op == "-":
            return a - b
        if op == "*":
            return a * b
        if op == "%":
            if self.exact:
                return a % b
            import mpmath

            return mpmath.fmod(a, b)
        if op == "/":
            if b == 0:
                raise MathError("除数为零")
            if self.exact:
                return Fraction(a) / Fraction(b)
            return a / b
        if op == "^":
            if self.exact:
                if isinstance(b, Fraction):
                    if b.denominator == 1:
                        p = int(b)
                        if abs(p) > 100000:
                            raise MathError("指数过大")
                        if a == 0 and p < 0:
                            raise MathError("0 的负数次幂")
                        return Fraction(a) ** p
                    # fractional exponent: try exact roots
                    q = b.denominator
                    root = _exact_nth_root(Fraction(a), q)
                    if root is None:
                        raise ExactOnlyError(f"{a}^{b} 不是有理数")
                    return Fraction(root) ** int(b.numerator)
                raise ExactOnlyError("指数不是有理数")
            import mpmath

            if a == 0 and b < 0:
                raise MathError("0 的负数次幂")
            return mpmath.power(a, b)
        raise MathError(f"未知运算符 {op}")

    def _call(self, name: str, arg_nodes: list, env: dict):
        if name in self.funcs:
            params, body = self.funcs[name]
            if len(params) != len(arg_nodes):
                raise MathError(f"{name} 需要 {len(params)} 个参数，得到 {len(arg_nodes)} 个")
            args = [self.eval(a, env) for a in arg_nodes]
            key = (name,) + tuple(str(a) for a in args)
            if key in self.memo:
                return self.memo[key]
            self.depth += 1
            if self.depth > 400:
                raise MathError(f"递归过深：{name}")
            new_env: dict[str, Any] = {}
            for p, v in zip(params, args):
                new_env[p] = v
            try:
                val = self.eval(body, new_env)
            finally:
                self.depth -= 1
            self.memo[key] = val
            return val

        args = [self.eval(a, env) for a in arg_nodes]

        def need(k: int):
            if len(args) != k:
                raise MathError(f"{name} 需要 {k} 个参数")

        if name == "fact":
            need(1)
            k = _as_int(args[0])
            if k < 0:
                raise MathError("fact 需要非负整数")
            if k > 20000:
                raise MathError("fact 参数过大")
            r = 1
            for i in range(2, k + 1):
                r *= i
            return r if self.exact else _to_mpf(Fraction(r))
        if name == "binom":
            need(2)
            n, k = _as_int(args[0]), _as_int(args[1])
            if n < 0 or k < 0:
                raise MathError("binom 需要非负整数")
            if k > n:
                return Fraction(0) if self.exact else _to_mpf(Fraction(0))
            from math import comb

            r = comb(n, k)
            return r if self.exact else _to_mpf(Fraction(r))
        if name == "perm":
            need(2)
            n, k = _as_int(args[0]), _as_int(args[1])
            if n < 0 or k < 0 or k > n:
                return Fraction(0) if self.exact else _to_mpf(Fraction(0))
            from math import perm as mperm

            r = mperm(n, k)
            return r if self.exact else _to_mpf(Fraction(r))
        if name == "abs":
            need(1)
            return abs(args[0])
        if name == "floor":
            need(1)
            if self.exact:
                return args[0].numerator // args[0].denominator
            import mpmath

            return mpmath.floor(args[0])
        if name == "ceil":
            need(1)
            if self.exact:
                return -((-args[0].numerator) // args[0].denominator)
            import mpmath

            return mpmath.ceil(args[0])
        if name == "mod":
            need(2)
            return self._binop("%", args[0], args[1])
        if name == "gcd":
            need(2)
            import math

            return math.gcd(_as_int(args[0]), _as_int(args[1]))
        if name == "min":
            return min(args)
        if name == "max":
            return max(args)
        if name == "sqrt":
            need(1)
            if self.exact:
                r = _exact_nth_root(Fraction(args[0]), 2)
                if r is None:
                    raise ExactOnlyError("sqrt 结果不是有理数")
                return r
            import mpmath

            if args[0] < 0:
                raise MathError("对负数开平方")
            return mpmath.sqrt(args[0])
        if name in ("log", "ln", "exp", "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "log10"):
            if self.exact:
                raise ExactOnlyError(f"{name}(...) 无法用有理数精确表示")
            import mpmath

            x = args[0] if args else None
            if x is None:
                raise MathError(f"{name} 缺少参数")
            if name in ("log", "ln"):
                if len(args) == 2:
                    return mpmath.log(x, args[1])
                return mpmath.log(x)
            if name == "log10":
                return mpmath.log10(x)
            if name == "exp":
                return mpmath.exp(x)
            return getattr(mpmath, name)(x)
        if name == "sign":
            need(1)
            v = args[0]
            return 1 if v > 0 else (-1 if v < 0 else 0)
        raise MathError(f"未知函数：{name}")


def _truthy(v) -> bool:
    if isinstance(v, bool):
        return v
    try:
        return v != 0
    except Exception:
        return bool(v)


def _fmt_val(v) -> str:
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, Fraction):
        return str(v)
    try:
        import mpmath

        return mpmath.nstr(v, 24)
    except Exception:
        return str(v)


def _parse_definition(text: str) -> tuple[str, list[str], Any]:
    # find first '=' that is not part of '==', '!=', '<=', '>='
    depth = 0
    in_str = False
    pos = -1
    i = 0
    while i < len(text):
        c = text[i]
        if c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
        elif c == "=" and depth == 0:
            prev = text[i - 1] if i > 0 else ""
            nxt = text[i + 1] if i + 1 < len(text) else ""
            if prev not in ("=", "!", "<", ">") and nxt != "=":
                pos = i
                break
        i += 1
    if pos < 0:
        raise MathError(f"定义缺少 '='：{text[:40]}")
    lhs = text[:pos].strip()
    rhs = text[pos + 1:].strip()
    m = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)\s*(?:\(([^)]*)\))?$", lhs)
    if not m:
        raise MathError(f"定义左侧格式不对：{lhs[:40]}")
    fname = m.group(1).lower()
    params = [p.strip().lower() for p in (m.group(2) or "").split(",") if p.strip()]
    body = Parser(rhs).parse()
    return fname, params, body


@register(
    "verify_math",
    "精确数学验证（不是心算）：用精确分数（exact）或 64 位高精度（auto）验证等式/不等式/恒等式，逐点代入范围，找反例。"
    "语法示例：definitions 如 'a(n) = n == 1 ? 1 : 2*a(n-1)+1'、'S(n) = sumk(k -> 1/(k*(k+1)), 1, n)'；"
    "checks 每项 {label, expr, expected?, over?}；over 如 {'variable':'n','from':1,'to':100} 或 {'variable':'x','values':[-2,'1/3','sqrt(2)']}。"
    "支持 + - * / ^ %、比较 == != < <= > >=、?:、sumk/prodk、fact/binom/perm/sqrt/abs/floor/mod/gcd/log/ln/exp/sin/cos/pi。"
    "每条检查最多 500 个点，最多 100 条检查，最多 100 条定义。"
    "注意：`=` 用于定义，`==` 用于判断等式；exact 不能处理无法保持有理数精确性的表达式，auto 可能切换为高精度近似（近似结果必须明确说明是近似）；"
    "检查有限个点成立不能当作全称证明，只用于数值验证或找反例；它不做自动证明，也不判断思路是否适合。",
    {
        "type": "object",
        "properties": {
            "definitions": {"type": "array", "items": {"type": "string"}, "description": "数学对象定义，如 'a(n) = ...'"},
            "checks": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "label": {"type": "string", "description": "检查项目名称"},
                        "expr": {"type": "string", "description": "要验证的表达式，如 'S(n) == n/(n+1)'"},
                        "expected": {"type": "string", "description": "可选：期望值表达式"},
                        "over": {
                            "type": "object",
                            "properties": {
                                "variable": {"type": "string"},
                                "from": {"type": "number"},
                                "to": {"type": "number"},
                                "values": {"type": "array", "items": {}},
                            },
                        },
                    },
                    "required": ["label", "expr"],
                },
            },
            "mode": {"type": "string", "enum": ["auto", "exact"], "description": "exact=只用精确分数；auto=无理数自动切换高精度"},
        },
        "required": ["checks"],
    },
    label=lambda a: f"验证公式（{len(a.get('checks') or [])} 项）" if a.get("checks") else "验证公式",
)
def tool_verify_math(ctx: ToolContext, args: dict) -> str:
    definitions = args.get("definitions") or []
    checks = args.get("checks") or []
    mode = str(args.get("mode") or "auto")
    if not isinstance(definitions, list) or not isinstance(checks, list):
        raise ToolError("definitions 和 checks 必须是数组")
    if len(definitions) > 100:
        raise ToolError("definitions 最多 100 条")
    if not checks:
        raise ToolError("至少提供一条 check")
    if len(checks) > 100:
        raise ToolError("checks 最多 100 条")

    funcs: dict[str, tuple[list[str], Any]] = {}
    consts: dict[str, Any] = {}
    for d in definitions:
        text = str(d or "").strip()
        if not text:
            continue
        if len(text) > 2000:
            raise ToolError("单条定义不能超过 2000 字符")
        try:
            fname, params, body = _parse_definition(text)
        except MathError as e:
            raise ToolError(f"定义解析失败「{text[:40]}」：{e}")
        if params:
            funcs[fname] = (params, body)
        else:
            consts[fname] = body

    blocks: list[str] = []
    total_pass = 0
    total_fail = 0
    overall_errors: list[str] = []

    for idx, chk in enumerate(checks, 1):
        if not isinstance(chk, dict):
            raise ToolError(f"第 {idx} 条检查格式不对")
        label = str(chk.get("label") or f"检查 {idx}")[:200]
        expr_text = str(chk.get("expr") or "")
        expected_text = chk.get("expected")
        if not expr_text or len(expr_text) > 2000:
            raise ToolError(f"检查「{label}」的 expr 需为 1–2000 字符")
        over = chk.get("over")

        try:
            expr_node = Parser(expr_text).parse()
            expected_node = Parser(str(expected_text)).parse() if expected_text not in (None, "") else None
        except MathError as e:
            overall_errors.append(f"「{label}」语法错误：{e}")
            blocks.append(f"检查项目：{label}\n结果：❌ 语法错误：{e}")
            total_fail += 1
            continue

        # build variable assignments
        assignments: list[dict] = []
        range_desc = ""
        if over:
            var = str(over.get("variable") or "").strip()
            if not re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", var):
                raise ToolError(f"检查「{label}」的 over.variable 不合法")
            if "from" in over or "to" in over:
                lo = int(over.get("from", 1))
                hi = int(over.get("to", 1))
                if hi < lo:
                    raise ToolError(f"检查「{label}」的 from 不能大于 to")
                if hi - lo + 1 > 500:
                    raise ToolError(f"检查「{label}」超过 500 个取值点，请缩小范围")
                vals = list(range(lo, hi + 1))
                range_desc = f"{var} = {lo} ... {hi}" if hi > lo else f"{var} = {lo}"
            else:
                raw_values = over.get("values")
                if not isinstance(raw_values, list) or not raw_values:
                    raise ToolError(f"检查「{label}」需要 over.values 数组")
                if len(raw_values) > 500:
                    raise ToolError(f"检查「{label}」超过 500 个取值点")
                vals = raw_values
                shown = "、".join(str(v) for v in raw_values[:8])
                range_desc = f"{var} ∈ {{{shown}{'…' if len(raw_values) > 8 else ''}}}"
            assignments = [{var: v} for v in vals]
        else:
            assignments = [{}]
            range_desc = "（无自由变量）"

        display_vals: list[Any] = []
        for a in assignments:
            v = a.get(over.get("variable")) if over else None
            if isinstance(v, (int, float)):
                display_vals.append(v)
            else:
                display_vals.append(v)

        def run(use_exact: bool) -> tuple[list[tuple[int, bool, str]], bool]:
            ev = Evaluator(funcs, use_exact)
            # evaluate constant definitions (non-function)
            base_env: dict[str, Any] = {}
            for cname, cbody in consts.items():
                base_env[cname] = ev.eval(cbody, base_env)
            results: list[tuple[int, bool, str]] = []
            for j, a in enumerate(assignments):
                env = dict(base_env)
                var_name = over.get("variable") if over else None
                raw = a.get(var_name) if var_name else None
                if var_name:
                    if isinstance(raw, str):
                        raw_node = Parser(raw).parse()
                        env[var_name] = ev.eval(raw_node, base_env)
                    elif isinstance(raw, bool):
                        env[var_name] = raw
                    else:
                        from decimal import Decimal

                        fr = Fraction(Decimal(str(raw)))
                        env[var_name] = fr if use_exact else _to_mpf(fr)
                val = ev.eval(expr_node, env)
                if expected_node is not None:
                    exp = ev.eval(expected_node, env)
                    ok = ev._binop("==", val, exp)
                    detail = f"{var_name}={raw}：左 = {_fmt_val(val)}，右 = {_fmt_val(exp)}" if var_name else f"左 = {_fmt_val(val)}，右 = {_fmt_val(exp)}"
                else:
                    if isinstance(val, bool):
                        ok = val
                        detail = f"{var_name}={raw}：{_fmt_val(val)}" if var_name else _fmt_val(val)
                    else:
                        ok = _truthy(val) if val in (0, 1) else _truthy(val)
                        detail = f"{var_name}={raw}：{_fmt_val(val)}" if var_name else _fmt_val(val)
                results.append((j, bool(ok), detail))
            return results, True

        used_mode = "exact（精确分数）"
        result_rows = None
        err_msg = None
        if mode == "exact":
            try:
                result_rows, _ = run(True)
                used_mode = "exact（精确分数）"
            except ExactOnlyError as e:
                err_msg = f"exact 模式下无法精确计算：{e}（可改用 mode: auto）"
            except MathError as e:
                err_msg = str(e)
        else:
            try:
                result_rows, _ = run(True)
                used_mode = "exact（精确分数）"
            except ExactOnlyError:
                try:
                    result_rows, _ = run(False)
                    used_mode = "high-precision（64 位有效数字）"
                except MathError as e:
                    err_msg = str(e)
            except MathError as e:
                err_msg = str(e)

        if err_msg:
            blocks.append(f"检查项目：{label}\n计算模式：{mode}\n结果：❌ 计算失败：{err_msg}")
            overall_errors.append(f"「{label}」计算失败：{err_msg}")
            total_fail += len(assignments)
            continue
        assert result_rows is not None
        passed = sum(1 for r in result_rows if r[1])
        failed = len(result_rows) - passed
        total_pass += passed
        total_fail += failed
        lines = [
            f"检查项目：{label}",
            f"计算模式：{used_mode}",
            f"验证范围：{range_desc}",
            f"通过数量：{passed} / {len(result_rows)}",
            f"失败数量：{failed}",
        ]
        if failed:
            fails = [r for r in result_rows if not r[1]][:10]
            lines.append("失败点：")
            lines.extend("  " + f[2] for f in fails)
            if failed > 10:
                lines.append(f"  …… 其余 {failed - 10} 个失败点未列出")
            lines.append("结果：❌ 有失败")
        else:
            lines.append("结果：✅ OK")
        blocks.append("\n".join(lines))

    header = f"共 {len(checks)} 项检查，通过 {total_pass} 个点，失败 {total_fail} 个点。" + ("结果：❌ 有失败" if total_fail or overall_errors else "结果：✅ 全部通过")
    return header + "\n\n" + "\n\n".join(blocks)
