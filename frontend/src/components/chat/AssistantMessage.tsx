import { Fragment, useEffect, useMemo, useState } from "react";
import { cls, fmtDuration, fmtTime } from "../../lib/format";
import { parseBlocks, type BlockNode } from "../../lib/blocks";
import { api, fileUrl } from "../../api/client";
import type { Message } from "../../types";
import { AssistantBlocks, DeliverableCard, extractDeliverables, MarkdownHtml, type Deliverable } from "../AssistantBlocks";
import { Spinner, useLightbox } from "../ui";
import { toast, useApp } from "../../store";
import {
  IconCheck, IconChevronRight, IconCircle, IconCopy, IconDownload, IconThumbDown, IconThumbUp, IconWarn, IconX,
} from "../icons";

export interface StepItem {
  toolCallId: string;
  toolName: string;
  label: string;
  state: string;
  input?: any;
  output?: any;
  errorText?: string;
}

export function collectSteps(parts: any[]): StepItem[] {
  return (parts || [])
    .filter((p) => p && p.type === "tool")
    .map((p) => ({
      toolCallId: p.toolCallId || "",
      toolName: p.toolName || "",
      label: p.label || p.toolName || "处理",
      state: p.state || "output-available",
      input: p.input,
      output: p.output,
      errorText: p.errorText,
    }));
}

interface ReasoningBlock {
  text: string;
  startedAt?: number;
  endedAt?: number;
}

interface WorkSection {
  kind: "work";
  reasoning: ReasoningBlock[];
  steps: StepItem[];
  figures: Deliverable[];
}

interface TextSection {
  kind: "text";
  text: string;
  parsed?: { nodes: BlockNode[] };
}

type Section = WorkSection | TextSection;

function buildSections(parts: any[], streaming: boolean): Section[] {
  const out: Section[] = [];
  const seen = new Set<string>();
  const lastIdx = parts.length - 1;
  const ensureWork = (): WorkSection => {
    const last = out[out.length - 1];
    if (last && last.kind === "work") return last;
    const sec: WorkSection = { kind: "work", reasoning: [], steps: [], figures: [] };
    out.push(sec);
    return sec;
  };
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p || typeof p !== "object") continue;
    const isLast = i === lastIdx;
    if (p.type === "reasoning") {
      const text = String(p.text || "");
      const open = streaming && isLast && !p.endedAt;
      if (!text.trim() && !open) continue;
      const sec = ensureWork();
      sec.reasoning.push({
        text,
        startedAt: typeof p.startedAt === "number" ? p.startedAt : undefined,
        endedAt: typeof p.endedAt === "number" ? p.endedAt : undefined,
      });
    } else if (p.type === "tool") {
      const sec = ensureWork();
      sec.steps.push({
        toolCallId: p.toolCallId || "",
        toolName: p.toolName || "",
        label: p.label || p.toolName || "处理",
        state: p.state || "output-available",
        input: p.input,
        output: p.output,
        errorText: p.errorText,
      });
      for (const d of extractDeliverables([p])) {
        if ((d.kind === "PNG" || d.kind === "SVG") && !seen.has(d.path)) {
          seen.add(d.path);
          sec.figures.push(d);
        }
      }
    } else if (p.type === "text") {
      const text = String(p.text || "");
      const open = streaming && isLast;
      if (!text.trim() && !open) continue;
      const last = out[out.length - 1];
      if (last && last.kind === "text") last.text += text;
      else out.push({ kind: "text", text });
    }
  }
  return out;
}

function joinTexts(parts: any[]): string {
  const texts = (parts || []).filter((p) => p && p.type === "text" && p.text).map((p) => String(p.text));
  let joined = "";
  for (const t of texts) {
    if (!joined) joined = t;
    else if (joined.endsWith("\n") || t.startsWith("\n")) joined += t;
    else joined += "\n\n" + t;
  }
  return joined;
}

function reasoningDuration(blocks: ReasoningBlock[], now: number): number | undefined {
  let total = 0;
  let any = false;
  for (const b of blocks) {
    if (typeof b.startedAt !== "number") continue;
    any = true;
    const end = typeof b.endedAt === "number" ? b.endedAt : now;
    total += Math.max(0, end - b.startedAt);
  }
  return any ? total : undefined;
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function InlineFigure({ item }: { item: Deliverable }) {
  const url = fileUrl(item.path);
  const name = item.path.split("/").pop() || "图片";
  return (
    <figure className="paper-row flex flex-col gap-2 rounded-xl bg-panel px-3 py-2" style={{ border: "1px solid var(--line)" }}>
      <button
        type="button"
        className="block cursor-zoom-in"
        aria-label={`查看大图：${name}`}
        onClick={() => useLightbox.getState().show(url, name)}
      >
        <img
          src={url}
          alt={item.note || name}
          loading="lazy"
          className="mx-auto max-h-[22rem] w-auto max-w-full rounded-lg object-contain"
        />
      </button>
      <figcaption className="flex items-center justify-between gap-2 text-[13px] text-ink-3">
        <span className="min-w-0 truncate">{item.note ? `${name} · ${item.note}` : name}</span>
        <a
          href={fileUrl(item.path, true)}
          download={name}
          className="flex size-8 shrink-0 items-center justify-center rounded-lg text-ink-2 hover:bg-wash"
          title={`下载 ${name}`}
          aria-label={`下载 ${name}`}
        >
          <IconDownload size={16} />
        </a>
      </figcaption>
    </figure>
  );
}

export function AssistantMessage({
  message,
  streaming,
  errorMessage,
  onOpenPage,
  onAnchor,
  readOnly,
}: {
  message: Message;
  streaming?: boolean;
  errorMessage?: string | null;
  onOpenPage?: (node: any, siblings: any[]) => void;
  onAnchor?: (anchor: string, label: string) => void;
  readOnly?: boolean;
}) {
  const brandName = useApp((s) => s.site?.brandName || "TF AI");
  const parts = message.parts || [];
  const metadata = message.metadata || {};
  const textAll = useMemo(() => joinTexts(parts), [parts]);
  const sections = useMemo(() => buildSections(parts, !!streaming), [parts, streaming]);
  const parsedSections = useMemo(
    () =>
      sections.map((s) =>
        s.kind === "text"
          ? ({ ...s, parsed: parseBlocks(s.text) } as TextSection & { parsed: { nodes: BlockNode[] } })
          : s
      ),
    [sections]
  );
  const deliverables = useMemo(() => extractDeliverables(parts), [parts]);
  const bottomDeliverables = useMemo(
    () => deliverables.filter((d) => d.kind !== "PNG" && d.kind !== "SVG"),
    [deliverables]
  );
  const [copied, setCopied] = useState(false);
  const [like, setLike] = useState<"up" | "down" | null>(() =>
    metadata.feedback === "up" || metadata.feedback === "down" ? metadata.feedback : null
  );
  const [likeBusy, setLikeBusy] = useState(false);
  const sendFeedback = async (next: "up" | "down" | null) => {
    if (readOnly || likeBusy) return;
    const prev = like;
    setLike(next);
    setLikeBusy(true);
    try {
      await api(`/api/messages/${encodeURIComponent(message.id)}/feedback`, { method: "POST", body: { rating: next } });
    } catch (e: any) {
      setLike(prev);
      toast(e?.message || "评价失败，请稍后重试", { danger: true });
    } finally {
      setLikeBusy(false);
    }
  };
  const [openSteps, setOpenSteps] = useState<Record<string, boolean>>({});

  const now = useNow(!!streaming);

  const stepCount = useMemo(
    () => sections.reduce((n, s) => n + (s.kind === "work" ? s.steps.length : 0), 0),
    [sections]
  );
  const errorText = errorMessage || metadata.error || null;
  const startedAt = typeof metadata.startedAt === "number" ? metadata.startedAt : undefined;
  const finishedAt = typeof metadata.finishedAt === "number" ? metadata.finishedAt : undefined;
  const totalEnd = finishedAt ?? (streaming ? now : undefined);
  const totalMs = startedAt !== undefined && totalEnd !== undefined ? Math.max(0, totalEnd - startedAt) : undefined;
  const referencedInText = (path: string) =>
    textAll.includes(`(${path})`) || textAll.includes(`(${path.replace(/^\//, "")})`);

  const copyAnswer = () => {
    navigator.clipboard?.writeText(textAll).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="group/reply flex min-w-0 flex-col gap-3" data-quote-source={message.id}>
      <h3 className="sr-only">{brandName}说</h3>

      {streaming && parts.length === 0 && (
        <div className="typing-shine text-[15px] font-medium">正在思考…</div>
      )}

      {parsedSections.map((sec, i) => {
        const isLast = i === parsedSections.length - 1;
        if (sec.kind === "work") {
          const active = !!streaming && isLast;
          const timeText = totalMs !== undefined ? fmtDuration(totalMs) : undefined;
          let foldLabel: string;
          if (sec.steps.length > 0) {
            foldLabel = `${active ? "处理中" : "处理过程"} · ${sec.steps.length} 步`;
            if (timeText !== undefined) foldLabel += ` · 用时 ${timeText}`;
          } else if (active) {
            foldLabel = timeText !== undefined ? `思考中… ${timeText}` : "思考中…";
          } else if (timeText !== undefined) {
            foldLabel = `思考了 ${timeText}`;
          } else {
            foldLabel = "思考过程";
          }
          return (
            <Fragment key={`w${i}`}>
              <details className="thinking-fold group rounded-lg">
                <summary className="ml-0 inline-flex min-h-8 cursor-pointer select-none items-center gap-1 rounded-full px-2.5 text-[13.5px] text-ink-3 hover:bg-wash">
                  <IconChevronRight size={15} className="xz-chev shrink-0 transition-transform" />
                  <span className={cls(active && "typing-shine", "tabular-nums")}>{foldLabel}</span>
                </summary>
                <div className="mt-1 pt-1.5">
                  {sec.reasoning.map((b, j) => {
                    const bd = reasoningDuration([b], now);
                    const isOpen = typeof b.endedAt !== "number";
                    return (
                      <div key={j} className={cls(j > 0 && "mt-2")}>
                        {bd !== undefined && (
                          <div className="mb-1 px-1 text-[12.5px] text-ink-4 tabular-nums">
                            {isOpen
                              ? bd >= 1000 ? `思考中… ${fmtDuration(bd)}` : "思考中…"
                              : `思考了 ${fmtDuration(bd)}`}
                          </div>
                        )}
                        {b.text.trim() && (
                          <div className="rounded-2xl bg-panel px-4 py-3">
                            <MarkdownHtml text={b.text} className="text-[color:var(--ink-3)]" />
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {sec.steps.length > 0 && (
                    <ul aria-label="步骤" className="mt-2 flex flex-col gap-1">
                      {sec.steps.map((st) => {
                        const isPrivate = st.output === "（私密技能：内容不对外展示）";
                        return (
                        <li key={st.toolCallId || st.label} className="text-[13.5px]">
                          <button
                            type="button"
                            className={cls(
                              "inline-flex min-h-8 items-center gap-1.5 rounded-lg px-1.5 text-left hover:bg-wash",
                              st.state === "running" ? "text-ink-2" : "text-ink-3"
                            )}
                            onClick={() => {
                              if (!isPrivate) setOpenSteps((s) => ({ ...s, [st.toolCallId]: !s[st.toolCallId] }));
                            }}
                            title={isPrivate ? "私密技能，内容不展示" : st.state === "output-error" ? `这一步失败，${brandName}会尝试其他方法` : undefined}
                          >
                            {st.state === "running" ? (
                              <Spinner size={13} />
                            ) : st.state === "output-error" ? (
                              <IconX size={14} className="text-danger" />
                            ) : st.state === "output-available" ? (
                              <IconCheck size={14} className="text-ok" />
                            ) : (
                              <IconCircle size={14} />
                            )}
                            <span>{st.label}</span>
                            {!isPrivate && <IconChevronRight size={12} className={cls("transition-transform", openSteps[st.toolCallId] && "rotate-90")} />}
                          </button>
                          {!isPrivate && openSteps[st.toolCallId] && (
                            <pre className="mt-1 max-h-64 overflow-auto scroll-thin whitespace-pre-wrap break-words rounded-xl bg-panel px-3 py-2 font-mono text-[12.5px] leading-relaxed text-ink-2">
                              {typeof st.output === "string" ? st.output : JSON.stringify(st.output ?? st.input ?? {}, null, 2)}
                            </pre>
                          )}
                        </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </details>
              {sec.figures
                .filter((d) => !referencedInText(d.path))
                .map((d) => (
                  <InlineFigure key={d.path} item={d} />
                ))}
            </Fragment>
          );
        }
        const textParsed = (sec as TextSection & { parsed?: { nodes: BlockNode[] } }).parsed;
        const nodes = textParsed?.nodes || [];
        if (!nodes.length) return null;
        return (
          <div key={`t${i}`} className="min-w-0">
            <AssistantBlocks
              nodes={nodes}
              onAnchor={onAnchor}
              onOpenPage={(node) => onOpenPage?.(node, nodes.filter((n) => n.type === "page"))}
            />
            {streaming && isLast && (
              <span className="xz-blink ml-0.5 inline-block h-4 w-[2px] translate-y-[2px] rounded bg-ink-2" aria-hidden="true" />
            )}
          </div>
        );
      })}

      {bottomDeliverables.length > 0 && (
        <ul aria-label="这条回复的文件" className="flex flex-col gap-1.5 sm:max-w-[28rem]">
          {bottomDeliverables.map((d) => (
            <li key={d.path}>
              <DeliverableCard item={d} />
            </li>
          ))}
        </ul>
      )}

      {errorText && (
        <div role="alert" className="flex items-start gap-2 rounded-2xl bg-danger-soft px-4 py-3 text-[14.5px] leading-relaxed text-danger-text">
          <IconWarn size={17} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{errorText}</span>
        </div>
      )}

      {!streaming && (textAll.trim() || stepCount > 0) && (
        <div className="flex items-center gap-1 text-[13px] text-ink-3">
          <button
            type="button"
            aria-label="复制回答"
            title="复制回答"
            onClick={copyAnswer}
            className="flex min-h-8 items-center gap-1 rounded-lg px-2 hover:bg-wash hover:text-ink-2"
          >
            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
            {copied ? "已复制" : "复制回答"}
          </button>
          {!readOnly && (
            <>
          <button
            type="button"
            aria-label="赞"
            title="赞"
            aria-pressed={like === "up"}
            onClick={() => sendFeedback(like === "up" ? null : "up")}
            className={cls(
              "flex size-8 items-center justify-center rounded-lg hover:bg-wash",
              like === "up" ? "text-ok xz-like-pop" : "text-ink-3"
            )}
          >
            <IconThumbUp size={15} />
          </button>
          <button
            type="button"
            aria-label="踩"
            title="踩"
            aria-pressed={like === "down"}
            onClick={() => sendFeedback(like === "down" ? null : "down")}
            className={cls(
              "flex size-8 items-center justify-center rounded-lg hover:bg-wash",
              like === "down" ? "text-danger xz-like-pop" : "text-ink-3"
            )}
          >
            <IconThumbDown size={15} />
          </button>
            </>
          )}
          {(metadata.finishedAt || message.createdAt) && (
            <time
              className="ml-1"
              title={`${new Date(metadata.finishedAt || message.createdAt).toLocaleString("zh-CN")}${metadata.stopped ? " · 已停止" : " · 完成"}`}
            >
              {metadata.stopped ? "已停止 · " : ""}
              {fmtTime(metadata.finishedAt || message.createdAt)}
            </time>
          )}
        </div>
      )}
    </div>
  );
}
