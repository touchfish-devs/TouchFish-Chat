import { useEffect } from "react";
import type { BlockNode } from "../../lib/blocks";
import { AssistantBlocks, MarkdownHtml } from "../AssistantBlocks";
import { IconArrowLeft, IconChevronLeft, IconChevronRight, IconShot, IconX } from "../icons";

export type PageNode = Extract<BlockNode, { type: "page" }>;

export interface PageStackEntry {
  node: PageNode;
  siblings: PageNode[];
  index: number;
  messageId: string;
}

export function PageDialog({
  stack,
  onPop,
  onClose,
  onSwitchSibling,
  onPushNested,
  onAnchor,
  onLongShot,
}: {
  stack: PageStackEntry[];
  onPop: () => void;
  onClose: () => void;
  onSwitchSibling: (index: number) => void;
  onPushNested: (child: PageNode, siblings: PageNode[]) => void;
  onAnchor: (anchor: string, label: string) => void;
  onLongShot?: () => void;
}) {
  useEffect(() => {
    if (!stack.length) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stack.length, onClose]);

  if (!stack.length) return null;
  const top = stack[stack.length - 1];
  const total = top.siblings.length;
  const hasPrev = top.index > 0;
  const hasNext = top.index < total - 1;
  const childPages = top.node.children.filter((c): c is PageNode => c.type === "page");
  return (
    <div className="fixed inset-0 z-50 flex" role="presentation">
      <div className="xz-fade absolute inset-0" style={{ background: "var(--scrim)" }} onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        data-layer="page"
        data-variant="page"
        className="xz-pop relative z-10 m-0 flex h-dvh w-full flex-col overflow-hidden bg-canvas shadow-pop sm:m-auto sm:h-[calc(100dvh-3rem)] sm:w-[min(46rem,calc(100%-3rem))] sm:rounded-3xl"
      >
        {/* header */}
        <div className="flex items-center gap-1 border-b py-1.5 pl-1.5 pr-3" style={{ borderColor: "var(--line)" }}>
          <button
            type="button"
            aria-label="返回"
            title="返回"
            onClick={() => (stack.length > 1 ? onPop() : onClose())}
            className="flex size-10 shrink-0 items-center justify-center rounded-lg text-ink-2 hover:bg-wash hover:text-ink"
          >
            <IconArrowLeft size={19} />
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-1 text-[14px] text-ink-3">
            {stack.slice(0, -1).map((e, i) => (
              <span key={i} className="inline-flex min-w-0 items-center">
                <span className="max-w-[8rem] truncate">{e.node.label}</span>
                <span className="mx-1 text-ink-4">›</span>
              </span>
            ))}
            <h2 data-layer-label className="min-w-0 truncate text-[16px] font-semibold text-ink">
              <MarkdownHtml text={top.node.label} inline />
            </h2>
          </div>
          {total > 1 && (
            <span role="group" aria-label="版本" className="mr-1 hidden items-center gap-0.5 rounded-lg bg-panel px-1 py-0.5 text-[13px] text-ink-2 sm:inline-flex">
              <button type="button" aria-label="上一版" disabled={!hasPrev} onClick={() => onSwitchSibling(top.index - 1)} className="flex size-7 items-center justify-center rounded-md hover:bg-wash disabled:opacity-30">
                <IconChevronLeft size={14} />
              </button>
              <span className="px-1 tabular-nums">{top.index + 1} / {total}</span>
              <button type="button" aria-label="下一版" disabled={!hasNext} onClick={() => onSwitchSibling(top.index + 1)} className="flex size-7 items-center justify-center rounded-md hover:bg-wash disabled:opacity-30">
                <IconChevronRight size={14} />
              </button>
            </span>
          )}
          {onLongShot && (
            <button type="button" title="长截图" aria-label="长截图" onClick={onLongShot} className="flex size-10 items-center justify-center rounded-lg text-ink-2 hover:bg-wash">
              <IconShot size={18} />
            </button>
          )}
          <button type="button" title="关闭" aria-label="关闭" onClick={onClose} className="flex size-10 items-center justify-center rounded-lg text-ink-2 hover:bg-wash">
            <IconX size={19} />
          </button>
        </div>

        {/* body */}
        <div className="xz-page-scroll scroll-thin" data-layer-scroll>
          <div className="px-5 py-5 sm:px-7">
            <AssistantBlocks
              nodes={top.node.children}
              onAnchor={onAnchor}
              onOpenPage={(child) => onPushNested(child as PageNode, childPages)}
            />
          </div>
        </div>

        {/* footer nav */}
        {total > 1 && (
          <nav aria-label="翻页" className="grid grid-cols-2 gap-2 border-t px-5 pb-5 pt-3" style={{ borderColor: "var(--line)" }}>
            <button
              type="button"
              disabled={!hasPrev}
              onClick={() => onSwitchSibling(top.index - 1)}
              className="flex min-h-12 flex-col items-start justify-center rounded-xl px-3 text-left hover:bg-wash disabled:opacity-30"
            >
              <span className="inline-flex items-center gap-1 text-[13px] text-ink-3"><IconChevronLeft size={14} /> 上一页</span>
              <span className="max-w-full truncate text-[14.5px] text-ink">{hasPrev ? top.siblings[top.index - 1].label : "—"}</span>
            </button>
            <button
              type="button"
              disabled={!hasNext}
              onClick={() => onSwitchSibling(top.index + 1)}
              className="flex min-h-12 flex-col items-end justify-center rounded-xl px-3 text-right hover:bg-wash disabled:opacity-30"
            >
              <span className="inline-flex items-center gap-1 text-[13px] text-ink-3">下一页 <IconChevronRight size={14} /></span>
              <span className="max-w-full truncate text-[14.5px] text-ink">{hasNext ? top.siblings[top.index + 1].label : "—"}</span>
            </button>
          </nav>
        )}
      </div>
    </div>
  );
}
