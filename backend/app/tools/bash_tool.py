"""bash: a restricted virtual Bash working inside the student's workspace."""
import fnmatch
import json
import re
import shlex

from .. import workspace as ws
from .context import ToolContext, ToolError, register


ALLOWED_CMDS = {
    "pwd", "ls", "cd", "cat", "head", "tail", "wc", "grep", "find", "echo", "mkdir", "touch", "cp", "mv",
    "rm", "sort", "uniq", "tree", "date", "whoami",
}


def _split_top(script: str, seps=("&&", ";")) -> list[str]:
    out: list[str] = []
    buf = ""
    quote = ""
    i = 0
    while i < len(script):
        c = script[i]
        if quote:
            buf += c
            if c == quote and (i == 0 or script[i - 1] != "\\"):
                quote = ""
            i += 1
            continue
        if c in ("'", '"'):
            quote = c
            buf += c
            i += 1
            continue
        matched = False
        for sep in seps:
            if script.startswith(sep, i):
                out.append(buf)
                buf = ""
                i += len(sep)
                matched = True
                break
        if not matched:
            buf += c
            i += 1
    out.append(buf)
    return [x.strip() for x in out if x.strip()]


def _split_pipes(cmd: str) -> list[str]:
    parts: list[str] = []
    buf = ""
    quote = ""
    i = 0
    while i < len(cmd):
        c = cmd[i]
        if quote:
            buf += c
            if c == quote and cmd[i - 1] != "\\":
                quote = ""
            i += 1
            continue
        if c in ("'", '"'):
            quote = c
            buf += c
            i += 1
            continue
        if c == "|":
            parts.append(buf.strip())
            buf = ""
            i += 1
            continue
        buf += c
        i += 1
    parts.append(buf.strip())
    return parts


def _abs(ctx: ToolContext, cwd: str, p: str) -> str:
    if not p:
        return cwd
    p = p.replace("\\", "/")
    if p.startswith("~"):
        p = p[1:]
    if p.startswith("/"):
        return ws.normalize_rel(p)
    base = cwd if cwd else ""
    return ws.normalize_rel((base + "/" + p) if base else p)


class VirtualBash:
    def __init__(self, ctx: ToolContext, cwd: str):
        self.ctx = ctx
        self.cwd = ws.normalize_rel(cwd or "")
        self.out: list[str] = []

    def run(self, script: str) -> str:
        if len(script) > 8000:
            raise ToolError("脚本过长（最多 8000 字符）")
        for raw in _split_top(script):
            self._run_line(raw)
        return "\n".join(self.out) if self.out else "（没有输出）"

    def _run_line(self, line: str) -> None:
        # redirection
        redirect = None
        append = False
        m = re.search(r"\s(>>?)\s*([^\s]+)\s*$", line)
        if m and not line.rstrip().endswith("2>&1"):
            redirect = m.group(2)
            append = m.group(1) == ">>"
            line = line[:m.start()].strip()
        segments = _split_pipes(line)
        stdin = ""
        for seg in segments:
            stdin = self._run_segment(seg, stdin)
        if redirect:
            rel = _abs(self.ctx, self.cwd, redirect.strip("'\""))
            ws.write_text_file(self.ctx.username, rel, stdin + ("\n" if stdin and not stdin.endswith("\n") else ""), append=append)
            self.out.append(f"（已写入 /{rel}）")
        elif stdin:
            self.out.append(stdin)

    def _run_segment(self, seg: str, stdin: str) -> str:
        try:
            tokens = shlex.split(seg, posix=True)
        except ValueError as e:
            return f"命令解析失败：{e}"
        if not tokens:
            return ""
        cmd = tokens[0]
        args = tokens[1:]

        # virtual interpreters
        if cmd in ("python", "python3", "node"):
            return self._virtual_interpreter(cmd, args, seg)
        if cmd not in ALLOWED_CMDS:
            return f"bash: 命令「{cmd}」不在受限虚拟 Bash 的支持范围内（可用：ls、cat、grep、find、head、tail、wc、cp、mv、mkdir、rm 等文件操作，以及内置脚本）。"
        if cmd == "pwd":
            return "/" + self.cwd
        if cmd == "whoami":
            return self.ctx.username
        if cmd == "date":
            import datetime

            return datetime.datetime.now().strftime("%a %b %d %H:%M:%S %Y")
        if cmd == "cd":
            target = args[0] if args else ""
            rel = _abs(self.ctx, self.cwd, target)
            p = ws.abs_path(self.ctx.username, rel)
            if not p.is_dir():
                return f"cd: 目录不存在：/{rel}"
            self.cwd = rel
            return ""
        if cmd == "ls":
            long_ = any(a.startswith("-") and "l" in a for a in args)
            paths = [a for a in args if not a.startswith("-")] or [""]
            lines: list[str] = []
            for pa in paths:
                rel = _abs(self.ctx, self.cwd, pa) if pa else self.cwd
                p = ws.abs_path(self.ctx.username, rel)
                if p.is_file():
                    st = p.stat()
                    lines.append(f"{st.st_size:>8} {p.name}" if long_ else p.name)
                elif p.is_dir():
                    for e in ws.list_dir(self.ctx.username, rel):
                        name = e["path"].rsplit("/", 1)[-1] + ("/" if e["type"] == "dir" else "")
                        lines.append(f"{e['size']:>8} {name}" if long_ else name)
                else:
                    lines.append(f"ls: 找不到 /{rel}")
            return "\n".join(lines)
        if cmd == "cat":
            files = [a for a in args if not a.startswith("-")]
            if not files:
                return stdin
            chunks = []
            for f in files:
                rel = _abs(self.ctx, self.cwd, f)
                if not ws.file_exists(self.ctx.username, rel):
                    chunks.append(f"cat: 找不到 /{rel}")
                    continue
                chunks.append(ws.read_text_file(self.ctx.username, rel)[:60000])
            return "\n".join(chunks)
        if cmd in ("head", "tail"):
            n = 10
            files = []
            i = 0
            while i < len(args):
                if args[i] == "-n" and i + 1 < len(args):
                    n = int(args[i + 1])
                    i += 2
                elif re.match(r"^-\d+$", args[i]):
                    n = int(args[i][1:])
                    i += 1
                else:
                    files.append(args[i])
                    i += 1
            if not files:
                lines = stdin.splitlines()
            else:
                rel = _abs(self.ctx, self.cwd, files[0])
                if not ws.file_exists(self.ctx.username, rel):
                    return f"{cmd}: 找不到 /{rel}"
                lines = ws.read_text_file(self.ctx.username, rel).splitlines()
            return "\n".join(lines[:n] if cmd == "head" else lines[-n:])
        if cmd == "wc":
            mode = None
            files = []
            for a in args:
                if a in ("-l", "-w", "-c"):
                    mode = a
                elif not a.startswith("-"):
                    files.append(a)
            if files:
                rel = _abs(self.ctx, self.cwd, files[0])
                if not ws.file_exists(self.ctx.username, rel):
                    return f"wc: 找不到 /{rel}"
                text = ws.read_text_file(self.ctx.username, rel)
            else:
                text = stdin
            lines = len(text.splitlines())
            words = len(text.split())
            chars = len(text)
            val = lines if mode == "-l" else (words if mode == "-w" else chars)
            return f"{val} {(' /' + rel) if files else ''}".strip()
        if cmd == "grep":
            return self._grep(args, stdin)
        if cmd == "find":
            return self._find(args)
        if cmd == "echo":
            return " ".join(a for a in args if a not in ("-n", "-e"))
        if cmd == "mkdir":
            for a in args:
                if a.startswith("-"):
                    continue
                rel = _abs(self.ctx, self.cwd, a)
                ws.abs_path(self.ctx.username, rel).mkdir(parents=True, exist_ok=True)
            return ""
        if cmd == "touch":
            for a in args:
                rel = _abs(self.ctx, self.cwd, a)
                p = ws.abs_path(self.ctx.username, rel)
                p.parent.mkdir(parents=True, exist_ok=True)
                if not p.exists():
                    p.write_text("", encoding="utf-8")
            return ""
        if cmd in ("cp", "mv"):
            files = [a for a in args if not a.startswith("-")]
            if len(files) < 2:
                return f"{cmd}: 需要源路径和目标路径"
            src_rel = _abs(self.ctx, self.cwd, files[0])
            dst_rel = _abs(self.ctx, self.cwd, files[1])
            src = ws.abs_path(self.ctx.username, src_rel)
            dst = ws.abs_path(self.ctx.username, dst_rel)
            if not src.exists():
                return f"{cmd}: 找不到 /{src_rel}"
            import shutil

            dst.parent.mkdir(parents=True, exist_ok=True)
            if dst.is_dir():
                dst = dst / src.name
            if cmd == "cp":
                if src.is_dir():
                    shutil.copytree(src, dst, dirs_exist_ok=True)
                else:
                    shutil.copyfile(src, dst)
            else:
                shutil.move(str(src), str(dst))
            return ""
        if cmd == "rm":
            recursive = any(a.startswith("-") and ("r" in a or "R" in a) for a in args)
            targets = [a for a in args if not a.startswith("-")]
            msgs = []
            for t in targets:
                rel = _abs(self.ctx, self.cwd, t)
                if not rel:
                    msgs.append("rm: 不能删除根目录")
                    continue
                p = ws.abs_path(self.ctx.username, rel)
                if not p.exists():
                    msgs.append(f"rm: 找不到 /{rel}")
                    continue
                if p.is_dir():
                    if not recursive:
                        msgs.append(f"rm: /{rel} 是目录，需要 -r")
                        continue
                    import shutil

                    shutil.rmtree(p)
                else:
                    p.unlink()
            return "\n".join(msgs)
        if cmd in ("sort", "uniq"):
            lines = stdin.splitlines()
            if cmd == "sort":
                return "\n".join(sorted(lines))
            out = []
            prev = None
            for ln in lines:
                if ln != prev:
                    out.append(ln)
                prev = ln
            return "\n".join(out)
        if cmd == "tree":
            root_rel = _abs(self.ctx, self.cwd, args[0]) if args and not args[0].startswith("-") else self.cwd
            root = ws.abs_path(self.ctx.username, root_rel)
            lines = ["/" + root_rel]
            count = 0
            for p in sorted(root.rglob("*")):
                if count > 200:
                    lines.append("…")
                    break
                relp = p.relative_to(root).as_posix()
                depth = relp.count("/")
                lines.append("  " * (depth + 1) + relp.rsplit("/", 1)[-1])
                count += 1
            return "\n".join(lines)
        return ""

    def _grep(self, args: list[str], stdin: str) -> str:
        flags = set()
        rest = []
        for a in args:
            if a.startswith("-") and len(a) > 1 and not re.match(r"^-\d", a):
                flags.update(a[1:])
            else:
                rest.append(a)
        if not rest:
            return "grep: 缺少模式"
        pattern = rest[0]
        files = rest[1:]
        try:
            rx = re.compile(pattern, 0 if "i" not in flags else re.IGNORECASE)
        except re.error as e:
            return f"grep: 正则表达式有误：{e}"
        show_num = "n" in flags
        out: list[str] = []
        if files:
            for f in files:
                rel = _abs(self.ctx, self.cwd, f)
                if not ws.file_exists(self.ctx.username, rel):
                    out.append(f"grep: 找不到 /{rel}")
                    continue
                for i, ln in enumerate(ws.read_text_file(self.ctx.username, rel).splitlines(), 1):
                    if rx.search(ln):
                        out.append(f"{('/' + rel) if len(files) > 1 or True else ''}:{i}:{ln}" if show_num else ln)
        else:
            for i, ln in enumerate(stdin.splitlines(), 1):
                if rx.search(ln):
                    out.append(f"{i}:{ln}" if show_num else ln)
        return "\n".join(out[:300])

    def _find(self, args: list[str]) -> str:
        root_arg = None
        name_pat = None
        i = 0
        while i < len(args):
            if args[i] == "-name" and i + 1 < len(args):
                name_pat = args[i + 1]
                i += 2
            elif args[i].startswith("-"):
                i += 1
            else:
                root_arg = args[i]
                i += 1
        rel = _abs(self.ctx, self.cwd, root_arg) if root_arg else self.cwd
        root = ws.abs_path(self.ctx.username, rel)
        out = []
        for p in sorted(root.rglob("*")):
            r = p.relative_to(root).as_posix()
            if name_pat and not (fnmatch.fnmatch(p.name, name_pat) or fnmatch.fnmatch(r, name_pat)):
                continue
            out.append("/" + (rel + "/" + r if rel else r))
        return "\n".join(out[:300]) or "（没有匹配）"

    def _virtual_interpreter(self, cmd: str, args: list[str], seg: str) -> str:
        u = self.ctx.username
        if cmd == "node":
            if len(args) >= 2 and args[0].endswith("check_md_math.js"):
                from .doc_tools import check_markdown

                target = _abs(self.ctx, self.cwd, args[1])
                if not ws.file_exists(u, target):
                    return f"找不到文件 /{target}"
                res = check_markdown(u, target)
                lines = [res["report"]]
                lines.extend("  - " + p for p in res["problems"])
                return "\n".join(lines)
            return "受限的虚拟 Bash：只能运行内置脚本（如 node scripts/check_md_math.js <文件>），不支持任意 Node 程序。"
        # python
        if len(args) >= 1 and args[0].rsplit("/", 1)[-1] == "check_md_math.js":
            from .doc_tools import check_markdown

            target = _abs(self.ctx, self.cwd, args[1] if len(args) > 1 else "")
            res = check_markdown(u, target)
            return "\n".join([res["report"]] + ["  - " + p for p in res["problems"]])
        return "受限的虚拟 Bash：不支持运行任意 Python 代码（python -c 等），也没有对应的内置脚本；可用内置脚本 node scripts/check_md_math.js <文件>，其余请使用文件工具、verify_math、render_figure、check_document、export_document。"

@register(
    "bash",
    "在受限的虚拟 Bash 环境中运行命令（默认 cwd 为 /）。支持文件操作命令（ls、cat、head、tail、wc、grep、find、echo、mkdir、touch、cp、mv、rm、sort、uniq、tree）、"
    "管道与重定向，以及内置虚拟脚本：node scripts/check_md_math.js <文件>（检查 Markdown 的公式与图片）。不支持任意 Python/Node、联网或系统命令。",
    {
        "type": "object",
        "properties": {
            "script": {"type": "string", "description": "要执行的 Bash 脚本内容"},
            "cwd": {"type": "string", "description": "工作目录（默认 /）"},
        },
        "required": ["script"],
    },
    label=lambda a: "运行命令（bash）",
)
def tool_bash(ctx: ToolContext, args: dict) -> str:
    script = str(args.get("script") or "")
    if not script.strip():
        raise ToolError("script 不能为空")
    vb = VirtualBash(ctx, str(args.get("cwd") or ""))
    return vb.run(script)
