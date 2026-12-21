from dataclasses import dataclass, field
from typing import Any, Callable


class ToolError(Exception):
    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


@dataclass
class ToolContext:
    username: str
    chat_id: str
    message_id: str
    mode: str = "general"
    extra: dict[str, Any] = field(default_factory=dict)


@dataclass
class ToolDef:
    name: str
    description: str
    parameters: dict[str, Any]
    handler: Callable[[ToolContext, dict], str]
    label: Callable[[dict], str] | None = None

    def schema(self) -> dict:
        return {"name": self.name, "description": self.description, "parameters": self.parameters}


REGISTRY: dict[str, ToolDef] = {}


def register(name: str, description: str, parameters: dict, label: Callable[[dict], str] | None = None):
    def deco(fn):
        REGISTRY[name] = ToolDef(name, description, parameters, fn, label)
        return fn

    return deco


def all_schemas() -> list[dict]:
    return [t.schema() for t in REGISTRY.values()]


def label_for(name: str, args: dict | None) -> str:
    t = REGISTRY.get(name)
    if t and t.label:
        try:
            return t.label(args or {})
        except Exception:
            pass
    return name


def execute(ctx: ToolContext, name: str, args: dict) -> tuple[str, bool]:
    """Run a tool. Returns (output, is_error)."""
    t = REGISTRY.get(name)
    if not t:
        return (f"未知工具：{name}", True)
    try:
        out = t.handler(ctx, args or {})
        if out is None:
            out = "（完成）"
        return (str(out), False)
    except ToolError as e:
        return (e.message, True)
    except ValueError as e:
        return (f"参数有误：{e}", True)
    except Exception as e:  # noqa: BLE001
        return (f"工具执行失败：{type(e).__name__}: {e}", True)
