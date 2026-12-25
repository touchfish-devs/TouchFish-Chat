import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { fileUrl } from "../api/client";
import { cls, fmtRelative } from "../lib/format";
import { INTENT_LABELS, INTENT_PLACEHOLDERS, type QuoteItem } from "../lib/msg";
import type { Chat, ModelInfo, ModePolicy } from "../types";
import { toast, useApp } from "../store";
import { PopMenu, MenuItem, Spinner, useLightbox } from "./ui";
import {
  IconArrowUp, IconCamera, IconCheck, IconCopy, IconImage, IconMore, IconPaperclip, IconQuote,
  IconStop, IconX, IconComment, IconDownload, IconBook, IconFolder, IconShot, IconFullscreen, IconMinimize, IconGlobe,
} from "./icons";

export interface PendingFile {
  id: string;
  name: string;
  size: number;
  status: "uploading" | "uploaded" | "error";
  progress?: number;
  path?: string;
  url?: string;
  mediaType?: string;
  error?: string;
  file?: File;
}

export interface PendingQuote extends QuoteItem {
  key: string;
}

export interface PendingSteer {
  id: string;
  parts: any[];
  text: string;
}

export const EFFORT_IDS = ["off", "low", "medium", "high", "xhigh", "max"] as const;
export const EFFORT_LABELS: Record<string, string> = { off: "关闭", low: "低", medium: "中", high: "高", xhigh: "很高", max: "最高" };
export const effortLabel = (id: string): string => (id === "off" ? "不思考" : `推理${EFFORT_LABELS[id] || id}`);

const ATTACH_ICON_CLS =
  "inline-flex size-10 shrink-0 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-wash hover:text-ink";
const ATTACH_PILL_CLS =
  "pop-in inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full bg-accent px-3.5 text-[14.5px] font-medium whitespace-nowrap text-on-accent shadow-sm transition-[background-color,transform] duration-150 hover:bg-accent-hover active:scale-[0.97]";

function useCoarsePointer(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia("(pointer: coarse)");
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(pointer: coarse)").matches : false),
    () => false
  );
}

export function Composer({
  text,
  setText,
  textareaRef,
  onFocus,
  files,
  onAddFiles,
  onRemoveFile,
  onRetryFile,
  quotes,
  onUpdateQuote,
  onRemoveQuote,
  intent,
  onClearIntent,
  sending,
  stopping,
  canSend,
  hasUploading,
  onSend,
  onStop,
  models,
  modelId,
  effortId,
  policy,
  onModelChange,
  onEffortChange,
  webSearch,
  onToggleWebSearch,
  onOpenSidebar,
  pendingSteers,
  onDropSteer,
  onOpenManual,
  onOpenFiles,
  longShot,
  onToggleLongShot,
  canLongShot,
  onMore,
  mentions,
  setMentions,
  chatCandidates,
}: {
  text: string;
  setText: (v: string) => void;
  textareaRef: React.RefObject<HTMLTextAreaElement>;
  onFocus?: () => void;
  files: PendingFile[];
  onAddFiles: (files: File[]) => void;
  onRemoveFile: (id: string) => void;
  onRetryFile: (id: string) => void;
  quotes: PendingQuote[];
  onUpdateQuote: (key: string, patch: Partial<PendingQuote>) => void;
  onRemoveQuote: (key: string) => void;
  intent: string | null;
  onClearIntent: () => void;
  sending: boolean;
  stopping: boolean;
  canSend: boolean;
  hasUploading: boolean;
  onSend: () => void;
  onStop: () => void;
  models: ModelInfo[];
  modelId: string;
  effortId: string;
  policy?: ModePolicy;
  onModelChange: (id: string) => void;
  onEffortChange: (id: string) => void;
  webSearch: boolean;
  onToggleWebSearch: () => void;
  onOpenSidebar?: () => void;
  pendingSteers: PendingSteer[];
  onDropSteer: (id: string) => void;
  onOpenManual: () => void;
  onOpenFiles: () => void;
  longShot: boolean;
  onToggleLongShot: () => void;
  canLongShot?: boolean;
  onMore?: () => void;
  mentions: { id: string; title: string }[];
  setMentions: React.Dispatch<React.SetStateAction<{ id: string; title: string }[]>>;
  chatCandidates: Chat[];
}) {
  const brandName = useApp((s) => s.site?.brandName || "TF AI");
  const coarse = useCoarsePointer();
  const galleryRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [commentKey, setCommentKey] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const [fsSupported, setFsSupported] = useState(false);
  const [focused, setFocused] = useState(false);
  const blurTimer = useRef<number | null>(null);
  const [isFull, setIsFull] = useState(false);
  const showLightbox = useLightbox((s) => s.show);

  useLayoutEffect(() => {
    setFsSupported(typeof document.documentElement.requestFullscreen === "function");
    const onFs = () => setIsFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const max = Math.min(Math.round(window.innerHeight * 0.4), 320);
    el.style.height = Math.min(el.scrollHeight + 2, Math.max(max, 52)) + "px";
  }, [text, textareaRef]);

  const placeholder = intent
    ? INTENT_PLACEHOLDERS[intent] || "输入消息…"
    : sending
    ? "输入消息，Enter 补充"
    : "输入消息，Enter 发送，Shift+Enter 换行";

  const model = models.find((m) => m.id === modelId);
  const effortLocked = !!(policy?.lockedEffort || model?.lockedEffort);
  const modelLocked = !!policy?.lockedModel || models.length <= 1;

  const doSend = () => {
    if (sending) {
      onSend();
      return;
    }
    if (hasUploading) {
      toast("文件上传完成后才能发送");
      return;
    }
    if (files.some((f) => f.status === "error")) {
      toast("有文件上传失败，请重试或移除后再发送");
      return;
    }
    onSend();
  };

  const startComment = (q: PendingQuote) => {
    setCommentKey(q.key);
    setCommentDraft(q.comment || "");
  };

  const saveComment = (send: boolean) => {
    if (commentKey) {
      onUpdateQuote(commentKey, { comment: commentDraft.trim() || undefined });
    }
    setCommentKey(null);
    if (send) {
      window.setTimeout(() => doSend(), 0);
    }
  };

  return (
    <div className="shrink-0 bg-canvas xz-longshot-hide">
      <div className="mx-auto w-full max-w-[48rem] px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-1 sm:px-6">
        {/* pending steers */}
        {pendingSteers.length > 0 && (
          <div aria-label="补充消息" className="mb-2 flex max-h-[30dvh] flex-col gap-1.5 overflow-y-auto scroll-thin">
            {pendingSteers.map((st) => (
              <div key={st.id} className="flex items-center gap-2 rounded-2xl bg-panel px-3 py-2 text-[14px]">
                <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[12.5px] font-medium text-accent-text">补充</span>
                <span className="min-w-0 flex-1 truncate text-ink-2">{st.text}</span>
                <span className="shrink-0 text-[12.5px] text-ink-3">补充 · 等这步完成</span>
                <button type="button" className="shrink-0 rounded-lg px-2 py-1 text-[13px] text-ink-3 hover:bg-wash" onClick={() => onDropSteer(st.id)}>
                  不发了
                </button>
              </div>
            ))}
          </div>
        )}

        <div
          className={cls(
            "relative rounded-[26px] bg-raised shadow-float ring-1 transition-[box-shadow] duration-200",
            "focus-within:shadow-[var(--depth-float),0_0_0_4px_var(--accent-ring)]"
          )}
          style={{ ["--tw-ring-color" as any]: "var(--line)" }}
        >
          {/* intent pill */}
          {intent && (
            <div className="flex items-center gap-1 px-3 pt-2.5">
              <span className="pop-in inline-flex items-center gap-0.5 rounded-full bg-accent-soft py-0.5 pl-3 pr-0.5 text-[14px] font-medium text-accent-text">
                <span data-label>{INTENT_LABELS[intent] || intent}</span>
                <button
                  type="button"
                  aria-label={`取消「${INTENT_LABELS[intent] || intent}」`}
                  title="取消（Esc）"
                  onClick={onClearIntent}
                  className="flex size-6 items-center justify-center rounded-full hover:bg-accent-line/40"
                >
                  <IconX size={14} />
                </button>
              </span>
            </div>
          )}

          {/* quotes tray */}
          {quotes.length > 0 && (
            <ul aria-label="要引用的内容" className="flex max-h-[30dvh] flex-col gap-1.5 overflow-y-auto scroll-thin px-3 pt-2.5">
              {quotes.map((q) => (
                <li key={q.key} className="rounded-[14px] bg-panel dark:bg-sunken">
                  {commentKey === q.key ? (
                    <div aria-label="评论选中的内容" className="p-2.5">
                      <textarea
                        autoFocus
                        value={commentDraft}
                        onChange={(e) => setCommentDraft(e.target.value.slice(0, 500))}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            saveComment(e.ctrlKey || e.metaKey);
                          }
                          if (e.key === "Escape") {
                            e.stopPropagation();
                            setCommentKey(null);
                          }
                        }}
                        placeholder="写下你的评论或问题…"
                        className="min-h-20 w-full resize-none rounded-xl border-0 bg-canvas px-3 py-2 text-[15px] text-ink outline-none"
                      />
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <span className="text-[12px] text-ink-3">Enter 保存，Ctrl+Enter 保存并发送，Shift+Enter 换行，Esc 取消</span>
                        <span className="flex shrink-0 gap-1.5">
                          <button type="button" className="rounded-lg px-2.5 py-1 text-[13.5px] text-ink-2 hover:bg-wash" onClick={() => setCommentKey(null)}>
                            取消
                          </button>
                          <button type="button" className="rounded-lg bg-accent px-2.5 py-1 text-[13.5px] text-on-accent" onClick={() => saveComment(false)}>
                            保存
                          </button>
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-1 px-2 py-1.5">
                      <div className="flex min-w-0 flex-1 items-start gap-1.5 text-[14px] leading-snug text-ink-2">
                        <IconQuote size={15} className="mt-0.5 shrink-0 text-ink-3" />
                        <span className="min-w-0 flex-1">
                          {q.card && (
                            <span className="mr-1.5 inline-block rounded-md bg-accent-soft px-1.5 py-0.5 text-[12px] font-medium text-accent-text">记忆卡</span>
                          )}
                          <span className="xz-clamp-2">{q.text}</span>
                        </span>
                      </div>
                      <button
                        type="button"
                        title={q.comment ? "改评论" : "写评论"}
                        aria-label={q.comment ? "改评论" : "写评论"}
                        className="flex size-8 shrink-0 items-center justify-center rounded-lg text-ink-3 hover:bg-wash hover:text-ink"
                        onClick={() => startComment(q)}
                      >
                        <IconComment size={16} />
                      </button>
                      <button
                        type="button"
                        aria-label="移除这段引用"
                        title="移除"
                        className="flex size-8 shrink-0 items-center justify-center rounded-lg text-ink-3 hover:bg-wash hover:text-ink"
                        onClick={() => onRemoveQuote(q.key)}
                      >
                        <IconX size={15} />
                      </button>
                    </div>
                  )}
                  {commentKey !== q.key && q.comment && (
                    <div className="mx-2 mb-1.5 rounded-xl bg-sunken px-2.5 py-1.5 text-[14px] text-ink-2 whitespace-pre-wrap">{q.comment}</div>
                  )}
                </li>
              ))}
            </ul>
          )}

          {/* attachments */}
          {files.length > 0 && (
            <ul aria-label="待发送的附件" className="scroll-thin flex gap-3 overflow-x-auto px-3 pb-1 pt-3">
              {files.map((f) => (
                <li
                  key={f.id}
                  className={cls(
                    "rise relative size-[72px] shrink-0 overflow-hidden rounded-2xl bg-sunken",
                    f.status === "error" && "ring-2"
                  )}
                  style={f.status === "error" ? ({ ["--tw-ring-color" as any]: "var(--danger-line)" } as any) : undefined}
                  title={`${f.name}（${f.status === "uploading" ? "正在上传" : f.status === "error" ? "上传失败" : "已上传"}）`}
                >
                  {f.mediaType?.startsWith("image/") && f.url ? (
                    <img src={fileUrl(f.path || "")} alt={f.name} className="size-full cursor-zoom-in object-cover" onClick={() => showLightbox(fileUrl(f.path || ""), f.name)} />
                  ) : (
                    <span className="flex size-full items-center justify-center text-[11px] font-semibold uppercase text-ink-3">
                      {(f.name.split(".").pop() || "file").slice(0, 5)}
                    </span>
                  )}
                  {f.status === "uploading" && (
                    <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-canvas/70 text-[11.5px] text-ink-2">
                      <Spinner size={16} />
                      {f.progress != null ? `${f.progress}%` : "正在处理"}
                    </span>
                  )}
                  {f.status === "error" && (
                    <button
                      type="button"
                      aria-label={`重试上传 ${f.name}`}
                      title="重试上传"
                      onClick={() => onRetryFile(f.id)}
                      className="absolute inset-0 flex items-center justify-center bg-danger-soft/80 text-[11.5px] font-medium text-danger-text"
                    >
                      重试
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`移除 ${f.name}`}
                    onClick={() => onRemoveFile(f.id)}
                    className="absolute -right-0 -top-0 flex size-7 items-center justify-center rounded-full bg-canvas text-ink-2 shadow-sm hover:text-ink"
                  >
                    <IconX size={13} />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {/* mention popup */}
          {(() => {
            const mm = /@([^\s@]{0,30})$/.exec(text);
            if (mm === null || !focused) return null;
            const q = (mm[1] || "").toLowerCase();
            const cands = chatCandidates.filter((c) => (c.title || "新对话").toLowerCase().includes(q)).slice(0, 8);
            return (
              <div className="absolute inset-x-2 bottom-full z-20 mb-2 overflow-hidden rounded-2xl bg-canvas shadow-float dark:bg-sunken">
                <div className="px-3.5 pt-2.5 text-[12.5px] text-ink-3">{`引用其他对话供${brandName}查阅`}</div>
                <div role="listbox" aria-label="选择对话" className="max-h-[min(18rem,32dvh)] overflow-y-auto scroll-thin p-1">
                  {cands.length === 0 ? (
                    <div className="px-3 py-2.5 text-[14px] text-ink-3">{q ? `未找到标题含「${mm[1]}」的对话` : "暂无其他对话"}</div>
                  ) : (
                    cands.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        role="option"
                        aria-selected={false}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          const newText = text.replace(/@([^\s@]{0,30})$/, `@${c.title || "新对话"} `);
                          setText(newText);
                          setMentions((prev) => (prev.some((m) => m.id === c.id) ? prev : [...prev, { id: c.id, title: c.title || "新对话" }]));
                          window.setTimeout(() => textareaRef.current?.focus(), 0);
                        }}
                        className="flex min-h-10 w-full items-center justify-between gap-2 rounded-lg px-3 text-left text-[14.5px] text-ink hover:bg-wash dark:hover:bg-selected"
                      >
                        <span className="truncate">{c.title || "新对话"}</span>
                        <span className="shrink-0 text-[12px] text-ink-3">
                          对话 · {fmtRelative(c.updatedAt)}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            );
          })()}

          {/* textarea */}
          <textarea
            ref={textareaRef}
            value={text}
            rows={1}
            onFocus={() => {
              setFocused(true);
              onFocus?.();
            }}
            onBlur={() => {
              if (blurTimer.current) window.clearTimeout(blurTimer.current);
              blurTimer.current = window.setTimeout(() => setFocused(false), 150);
            }}
            onChange={(e) => {
              const v = e.target.value;
              setText(v);
              setMentions((prev) => prev.filter((m) => v.includes("@" + m.title)));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                doSend();
              }
              if (e.key === "Escape" && intent && !text) {
                onClearIntent();
              }
              if (e.key === "Backspace" && intent && !text) {
                onClearIntent();
              }
            }}
            onPaste={(e) => {
              const fl = Array.from(e.clipboardData?.files || []);
              if (fl.length) {
                e.preventDefault();
                onAddFiles(fl);
              }
            }}
            aria-label="输入消息"
            placeholder={placeholder}
            data-sending={sending ? "" : undefined}
            className="max-h-[40dvh] min-h-[52px] w-full resize-none bg-transparent px-4 pb-2 pt-3.5 text-[17px] leading-[1.65] text-ink outline-none placeholder:text-ink-3"
          />

          {/* toolbar */}
          <div className="flex items-center justify-between gap-2 px-2 pb-2">
            <div className="flex min-w-0 items-center gap-1">
              {/* attachment entry (mirrors the reference site: touch devices get camera + gallery
                  buttons; on desktop a selected task/intent turns the attach button into a
                  labelled 「拍照 / 选图」 pill) */}
              {coarse ? (
                <>
                  <button
                    type="button"
                    aria-label="拍照"
                    title="拍照"
                    className={intent ? ATTACH_PILL_CLS : ATTACH_ICON_CLS}
                    onClick={() => cameraRef.current?.click()}
                  >
                    <IconCamera size={20} />
                    {intent ? "拍照" : null}
                  </button>
                  <button
                    type="button"
                    aria-label="选择附件"
                    title="图片、PDF、TXT、MD"
                    className={ATTACH_ICON_CLS}
                    onClick={() => galleryRef.current?.click()}
                  >
                    <IconImage size={20} />
                  </button>
                </>
              ) : intent ? (
                <button
                  type="button"
                  aria-label="拍照或选择附件"
                  title="图片、PDF、TXT、MD（也可粘贴或拖入）"
                  className={ATTACH_PILL_CLS}
                  onClick={() => galleryRef.current?.click()}
                >
                  <IconCamera size={20} />
                  拍照
                  <span className="hidden sm:inline"> / 选图</span>
                </button>
              ) : (
                <button
                  type="button"
                  aria-label="添加附件"
                  title="图片、PDF、TXT、MD（也可粘贴或拖入）"
                  className={ATTACH_ICON_CLS}
                  onClick={() => galleryRef.current?.click()}
                >
                  <IconPaperclip size={20} />
                </button>
              )}
              <input
                ref={galleryRef}
                type="file"
                multiple
                accept="image/*,application/pdf,.txt,.md,.markdown"
                className="hidden"
                onChange={(e) => {
                  onAddFiles(Array.from(e.target.files || []));
                  e.target.value = "";
                }}
              />
              <input
                ref={cameraRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  onAddFiles(Array.from(e.target.files || []));
                  e.target.value = "";
                }}
              />

              {/* model selector */}
              {!modelLocked && (
                <PopMenu
                  side="top"
                  align="left"
                  menuLabel={`切换模型（当前：${model?.label || "—"}）`}
                  button={
                    <button
                      type="button"
                      aria-label={`切换模型（当前：${model?.label || "—"}）`}
                      className="flex min-h-10 items-center gap-1 rounded-lg px-2.5 text-[14px] text-ink-2 hover:bg-sunken"
                    >
                      {model?.label || "模型"}
                    </button>
                  }
                >
                  {models.map((m) => (
                    <MenuItem key={m.id} onClick={() => onModelChange(m.id)}>
                      <span className="flex size-4 items-center justify-center">{m.id === modelId && <IconCheck size={15} />}</span>
                      {m.label}
                    </MenuItem>
                  ))}
                </PopMenu>
              )}
              {/* effort selector */}
              {effortLocked ? (
                <span className="px-2 text-[13.5px] text-ink-3" title="当前对话的推理强度固定">
                  {modelLocked ? `${model?.label || ""} · ` : ""}{effortLabel(effortId)}
                </span>
              ) : (
                <PopMenu
                  side="top"
                  align="left"
                  menuLabel={`思考与推理强度（当前：${effortLabel(effortId)}）`}
                  button={
                    <button
                      type="button"
                      aria-label={`思考与推理强度（当前：${effortLabel(effortId)}）`}
                      title="思考与推理强度"
                      className="flex min-h-10 items-center rounded-lg px-2.5 text-[14px] text-ink-2 hover:bg-sunken"
                    >
                      {effortLabel(effortId)}
                    </button>
                  }
                >
                  {EFFORT_IDS.map((id) => (
                    <MenuItem key={id} onClick={() => onEffortChange(id)}>
                      <span className="flex size-4 items-center justify-center">{id === effortId && <IconCheck size={15} />}</span>
                      {id === "off" ? "不思考（关闭思考）" : `推理${EFFORT_LABELS[id]}`}
                    </MenuItem>
                  ))}
                </PopMenu>
              )}
              {/* web search toggle */}
              <button
                type="button"
                aria-pressed={webSearch}
                aria-label={webSearch ? "联网搜索已开启，点击关闭" : "联网搜索已关闭，点击开启"}
                title={webSearch ? "联网搜索：开（点击关闭）" : "联网搜索：关（点击开启）"}
                onClick={onToggleWebSearch}
                className={cls(
                  "flex min-h-10 items-center gap-1 rounded-lg px-2.5 text-[14px] transition-colors",
                  webSearch
                    ? "bg-accent-soft text-accent-text hover:bg-accent-line/30"
                    : "text-ink-3 hover:bg-sunken hover:text-ink-2"
                )}
              >
                <IconGlobe size={16} />
                <span>联网</span>
              </button>
              {modelLocked && effortLocked && (
                <span className="hidden px-1 text-[12.5px] text-ink-3 sm:inline" title="当前对话的模型和推理强度固定">
                  {model?.label}
                </span>
              )}
            </div>

            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              <PopMenu
                side="top"
                align="right"
                menuLabel="更多"
                button={
                  <button
                    type="button"
                    aria-label="更多"
                    className="flex size-10 items-center justify-center rounded-lg text-ink-2 hover:bg-sunken"
                  >
                    <IconMore size={20} />
                  </button>
                }
              >
                <MenuItem onClick={onOpenManual}>
                  <IconBook size={16} /> 使用手册
                </MenuItem>
                <MenuItem onClick={onOpenFiles}>
                  <IconFolder size={16} /> 我的文件
                </MenuItem>
                {(longShot || canLongShot) && (
                  <MenuItem onClick={onToggleLongShot}>
                    <IconShot size={16} /> {longShot ? "退出长截图" : "长截图"}
                  </MenuItem>
                )}
                {fsSupported && (
                  <MenuItem
                    onClick={() => {
                      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
                      else document.documentElement.requestFullscreen?.({ navigationUI: "hide" } as any).catch(() => {});
                    }}
                  >
                    {isFull ? <IconMinimize size={16} /> : <IconFullscreen size={16} />} {isFull ? "退出全屏" : "全屏"}
                  </MenuItem>
                )}
              </PopMenu>

              {sending ? (
                <button
                  type="button"
                  aria-label="停止生成"
                  title={stopping ? "正在停止…（再点一次立即断开）" : "停止生成"}
                  onClick={onStop}
                  className="flex size-10 items-center justify-center rounded-full bg-solid text-on-solid hover:bg-solid-hover"
                >
                  {stopping ? <Spinner size={16} /> : <IconStop size={18} />}
                </button>
              ) : (
                <button
                  type="button"
                  aria-label="发送"
                  disabled={!canSend || hasUploading}
                  onClick={doSend}
                  className="flex size-10 items-center justify-center rounded-full bg-accent text-on-accent transition-opacity hover:bg-accent-hover disabled:opacity-40"
                >
                  <IconArrowUp size={20} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
