import asyncio

from .context import REGISTRY, ToolContext, ToolError, all_schemas, execute, label_for


async def execute_async(ctx: ToolContext, name: str, args: dict) -> tuple[str, bool]:
    return await asyncio.to_thread(execute, ctx, name, args)


from . import _load_all  # noqa: E402,F401  (imports tool modules to populate the registry)

__all__ = ["REGISTRY", "ToolContext", "ToolError", "all_schemas", "execute", "label_for", "execute_async"]
