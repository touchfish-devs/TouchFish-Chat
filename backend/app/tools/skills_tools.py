"""activate_skill / read_skill_resource."""
from pathlib import Path

from .. import config
from ..db import get_db, get_setting, json_loads
from .context import ToolContext, ToolError, register

SKILL_NAMES = [
    "math-explanation", "physics-explanation", "chemistry-explanation", "biology-explanation",
    "distill-lesson", "exam-distill", "compact-print", "visualize","oi-talk",
]


def private_skill_names() -> set[str]:
    try:
        with get_db() as conn:
            raw = get_setting(conn, "private_skills", "[]")
        data = json_loads(raw, [])
        if isinstance(data, list):
            return {str(x) for x in data if str(x) in SKILL_NAMES}
    except Exception:
        pass
    return set()


def is_private_tool_call(tool_name: str, args: dict | None) -> bool:
    """私密技能的 activate_skill / read_skill_resource 结果：模型可见，前端不展示内容。"""
    if tool_name not in ("activate_skill", "read_skill_resource"):
        return False
    sname = str((args or {}).get("name") or "")
    return bool(sname) and sname in private_skill_names()
SKILL_LABELS = {
    "math-explanation": "数学讲解", "physics-explanation": "物理讲解", "chemistry-explanation": "化学讲解",
    "biology-explanation": "生物讲解", "distill-lesson": "整理课堂笔记", "exam-distill": "整卷精讲",
    "compact-print": "紧凑打印", "visualize": "交互可视化","oi-talk": "OI 相关（代码、题目解释、题解、算法分析、修复代码等）解释",
}


@register(
    "activate_skill",
    "加载专项技能的完整说明（工作流程与规范）。可用技能：math-explanation（数学讲解）、physics-explanation（物理讲解）、"
    "chemistry-explanation（化学讲解）、biology-explanation（生物讲解）、distill-lesson（讲义/课堂笔记精讲）、exam-distill（整卷逐题精讲）、"
    "compact-print（紧凑排版打印）、visualize（交互式可视化）、oi-talk（OI 相关解释）。先激活再按其中的流程工作。",
    {
        "type": "object",
        "properties": {"name": {"type": "string", "enum": SKILL_NAMES}},
        "required": ["name"],
    },
    label=lambda a: f"准备技能：{SKILL_LABELS.get(str(a.get('name') or ''), str(a.get('name') or ''))}",
)
def tool_activate_skill(ctx: ToolContext, args: dict) -> str:
    name = str(args.get("name") or "")
    if name not in SKILL_NAMES:
        raise ToolError(f"没有这个技能：{name}。可用：{', '.join(SKILL_NAMES)}")
    p = config.SKILLS_DIR / f"{name}.md"
    if not p.exists():
        raise ToolError(f"技能文件缺失：{name}")
    text = p.read_text(encoding="utf-8")
    res_dir = config.SKILLS_DIR / name
    extra = ""
    if res_dir.is_dir():
        files = sorted(x.name for x in res_dir.iterdir() if x.is_file())
        if files:
            extra = "\n\n可用参考资料（用 read_skill_resource 读取）：" + "、".join(files)
    return f"# 技能：{SKILL_LABELS.get(name, name)}\n\n{text}{extra}"


@register(
    "read_skill_resource",
    "读取某个技能的配套参考资料（文件名来自 activate_skill 返回的列表）。",
    {
        "type": "object",
        "properties": {
            "name": {"type": "string", "enum": SKILL_NAMES},
            "path": {"type": "string", "description": "参考资料文件名"},
        },
        "required": ["name", "path"],
    },
    label=lambda a: "读取参考资料",
)
def tool_read_skill_resource(ctx: ToolContext, args: dict) -> str:
    name = str(args.get("name") or "")
    rel = str(args.get("path") or "").strip().replace("\\", "/")
    if name not in SKILL_NAMES:
        raise ToolError("没有这个技能")
    if not rel or ".." in rel.split("/"):
        raise ToolError("path 不合法")
    base = (config.SKILLS_DIR / name).resolve()
    target = (base / rel).resolve()
    if base not in target.parents and target != base:
        raise ToolError("path 不合法")
    if not target.is_file():
        raise ToolError(f"参考资料不存在：{rel}")
    text = target.read_text(encoding="utf-8")
    return text[:60000]
