import { useEffect, useRef, useState } from "react";
import { cls } from "../../lib/format";
import type { QuoteItem } from "../../lib/msg";
import { IconComment, IconCopy, IconHighlighter, IconQuote } from "../icons";

interface SelState {
  x: number;
  y: number;
  above: boolean;
  quote: QuoteItem;
  tooLong: boolean;
}

export function SelectionToolbar({
  containerRef,
  onQuote,
  onHighlight,
}: {
  containerRef: React.RefObject<HTMLElement>;
  onQuote: (q: QuoteItem) => void;
  onHighlight: (q: QuoteItem) => void;
}) {
  const [sel, setSel] = useState<SelState | null>(null);
  const [commentMode, setCommentMode] = useState(false);
  const [comment, setComment] = useState("");
  const toolbarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const evaluate = () => {
      const s = window.getSelection();
      if (!s || s.isCollapsed || s.rangeCount === 0) {
        setSel((prev) => (prev ? { ...prev, hidden: true } as any : null));
        window.setTimeout(() => setSel((cur) => (cur && (cur as any).hidden ? null : cur)), 120);
        return;
      }
      const range = s.getRangeAt(0);
      const container = containerRef.current;
      if (!container) return;
      const anchorEl = range.commonAncestorContainer.nodeType === 1
        ? (range.commonAncestorContainer as HTMLElement)
        : (range.commonAncestorContainer.parentElement as HTMLElement);
      if (!anchorEl || !container.contains(anchorEl)) return;
      const sourceEl = anchorEl.closest("[data-quote-source]") as HTMLElement | null;
      if (!sourceEl) return;
      if (anchorEl.closest("summary")) return;
      const messageId = sourceEl.getAttribute("data-quote-source") || "";
      let text = s.toString();
      if (!text.trim()) return;
      const clipped = text.length > 1500;
      const tooLong = clipped;
      const fullText = sourceEl.innerText || "";
      const idx = fullText.indexOf(text);
      const before = idx >= 0 ? fullText.slice(Math.max(0, idx - 32), idx) : "";
      const after = idx >= 0 ? fullText.slice(idx + text.length, idx + text.length + 32) : "";
      const rect = range.getBoundingClientRect();
      const x = Math.max(150, Math.min(window.innerWidth - 150, rect.left + rect.width / 2));
      const above = rect.top > 120;
      const rawY = above ? rect.top - 10 : rect.bottom + 12;
      const y = Math.max(64, Math.min(window.innerHeight - 12, rawY));
      setCommentMode(false);
      setComment("");
      setSel({
        x,
        y,
        above,
        tooLong,
        quote: { messageId, text: clipped ? text.slice(0, 1500) : text, before, after },
      });
    };
    const onUp = (e: Event) => {
      if (toolbarRef.current && e.target instanceof Node && toolbarRef.current.contains(e.target)) return;
      window.setTimeout(evaluate, 10);
    };
    const onDown = (e: PointerEvent) => {
      if (toolbarRef.current && e.target instanceof Node && toolbarRef.current.contains(e.target)) return;
      setSel(null);
    };
    document.addEventListener("mouseup", onUp);
    document.addEventListener("touchend", onUp);
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("scroll", () => setSel(null), true);
    return () => {
      document.removeEventListener("mouseup", onUp);
      document.removeEventListener("touchend", onUp);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [containerRef]);

  if (!sel) return null;
  const clear = () => {
    setSel(null);
    setCommentMode(false);
    try {
      window.getSelection()?.removeAllRanges();
    } catch {}
  };
  const btnCls = "inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-[15px] text-ink hover:bg-wash";
  const posStyle: React.CSSProperties = {
    left: sel.x,
    top: sel.y,
    transform: sel.above ? "translate(-50%, -100%)" : "translate(-50%, 0)",
  };

  return (
    <div
      ref={toolbarRef}
      className="xz-sel-toolbar pop-in z-40 rounded-xl bg-canvas p-1 shadow-pop dark:bg-sunken"
      style={posStyle}
      role={commentMode ? "dialog" : "toolbar"}
      aria-label={commentMode ? "评论选中的内容" : "选中的内容"}
      onMouseDown={(e) => e.preventDefault()}
    >
      {commentMode ? (
        <div className="w-[min(22rem,calc(100vw-16px))] p-2.5">
          <div className="mb-1.5 line-clamp-2 text-[13px] text-ink-3">「{sel.quote.text.slice(0, 60)}…」</div>
          <textarea
            autoFocus
            value={comment}
            onChange={(e) => setComment(e.target.value.slice(0, 500))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                onQuote({ ...sel.quote, comment: comment.trim() || undefined });
                clear();
              }
              if (e.key === "Escape") clear();
            }}
            placeholder="写下你的评论或问题…"
            aria-label="评论选中的内容"
            className="min-h-20 w-full resize-none rounded-xl border-0 bg-panel px-3 py-2 text-[15px] text-ink outline-none"
          />
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <span className="text-[11.5px] text-ink-3">Enter 保存，Shift+Enter 换行，Esc 取消</span>
            <span className="flex shrink-0 gap-1.5">
              <button type="button" className="rounded-lg px-2.5 py-1 text-[13.5px] text-ink-2 hover:bg-wash" onClick={clear}>
                取消
              </button>
              <button
                type="button"
                className="rounded-lg bg-accent px-2.5 py-1 text-[13.5px] text-on-accent"
                onClick={() => {
                  onQuote({ ...sel.quote, comment: comment.trim() || undefined });
                  clear();
                }}
              >
                添加
              </button>
            </span>
          </div>
        </div>
      ) : sel.tooLong ? (
        <div className="flex items-center gap-2 px-2 py-1.5 text-[14px] text-ink-2">
          所选内容过长，请缩小引用范围
          <button
            type="button"
            className={cls(btnCls, "px-2")}
            onClick={() => {
              navigator.clipboard?.writeText(sel.quote.text).catch(() => {});
              clear();
            }}
          >
            <IconCopy size={16} /> 复制
          </button>
        </div>
      ) : (
        <div className="flex items-center">
          <button
            type="button"
            className={btnCls}
            onClick={() => {
              onHighlight(sel.quote);
              clear();
            }}
          >
            <IconHighlighter size={16} /> 划线
          </button>
          <button
            type="button"
            className={btnCls}
            onClick={() => {
              onQuote(sel.quote);
              clear();
            }}
          >
            <IconQuote size={16} /> 引用
          </button>
          <button type="button" className={btnCls} onClick={() => setCommentMode(true)}>
            <IconComment size={16} /> 评论
          </button>
          <button
            type="button"
            className={cls(btnCls, "hidden md:inline-flex")}
            onClick={() => {
              navigator.clipboard?.writeText(sel.quote.text).catch(() => {});
              clear();
            }}
          >
            <IconCopy size={16} /> 复制
          </button>
        </div>
      )}
    </div>
  );
}

export function applyHighlightsToDom(container: HTMLElement, highlights: any[]): void {
  const CSSAny = window as any;
  if (!CSSAny.CSS || !CSSAny.CSS.highlights || typeof (window as any).Highlight === "undefined") return;
  try {
    const ranges: Range[] = [];
    for (const hl of highlights || []) {
      if (!hl || !hl.messageId || !hl.text) continue;
      const root = container.querySelector(`[data-quote-source="${CSS.escape(hl.messageId)}"]`) as HTMLElement | null;
      if (!root) continue;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const nodes: { node: Text; start: number }[] = [];
      let full = "";
      let cur: Node | null;
      while ((cur = walker.nextNode())) {
        const t = cur as Text;
        nodes.push({ node: t, start: full.length });
        full += t.data;
      }
      let idx = -1;
      const candidates: number[] = [];
      if (hl.before) {
        const ctx = full.indexOf(hl.before + hl.text);
        if (ctx >= 0) candidates.push(ctx + hl.before.length);
      }
      let pos = full.indexOf(hl.text);
      while (pos >= 0) {
        if (!candidates.includes(pos)) candidates.push(pos);
        pos = full.indexOf(hl.text, pos + 1);
        if (candidates.length > 20) break;
      }
      idx = candidates.length ? candidates[0] : -1;
      if (idx < 0) continue;
      const end = idx + hl.text.length;
      const findNode = (offset: number) => {
        for (let i = nodes.length - 1; i >= 0; i--) {
          if (nodes[i].start <= offset) {
            return { node: nodes[i].node, offset: offset - nodes[i].start };
          }
        }
        return null;
      };
      const s = findNode(idx);
      const e = findNode(end);
      if (!s || !e) continue;
      const range = document.createRange();
      try {
        range.setStart(s.node, Math.min(s.offset, s.node.data.length));
        range.setEnd(e.node, Math.min(e.offset, e.node.data.length));
        ranges.push(range);
      } catch {}
    }
    const h = new (window as any).Highlight(...ranges);
    CSSAny.CSS.highlights.set("xz-hl", h);
  } catch {}
}
