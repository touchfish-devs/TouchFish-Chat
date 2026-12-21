import { useMemo, useState } from "react";
import { fileUrl } from "../../api/client";
import { cls, fmtTime } from "../../lib/format";
import { INTENT_LABELS, parseUserParts } from "../../lib/msg";
import { toast, useApp } from "../../store";
import type { Message } from "../../types";
import { useLightbox, PopMenu, MenuItem } from "../ui";
import { IconCheck, IconChevronLeft, IconChevronRight, IconCopy, IconDownload, IconMore, IconPencil, IconQuote, IconSpark } from "../icons";

export function UserMessage({
  message,
  versions,
  versionIndex,
  onSwitchVersion,
  onEdit,
  disabled,
}: {
  message: Message;
  versions?: string[];
  versionIndex?: number;
  onSwitchVersion?: (id: string) => void;
  onEdit?: (messageId: string, newText: string) => void;
  disabled?: boolean;
}) {
  const brandName = useApp((s) => s.site?.brandName || "TF AI");
  const parsed = useMemo(() => parseUserParts(message.parts || []), [message.parts]);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [copied, setCopied] = useState(false);
  const showLightbox = useLightbox((s) => s.show);
  const praised = !!(message.metadata && message.metadata.praised);
  const isSteer = parsed.steer || !!(message.metadata && message.metadata.steer);

  const copyText = () => {
    navigator.clipboard?.writeText(parsed.text).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const images = parsed.files.filter((f) => (f.mediaType || "").startsWith("image/"));
  const docs = parsed.files.filter((f) => !(f.mediaType || "").startsWith("image/"));

  return (
    <div className="group/question flex flex-col items-end gap-2 pl-8 sm:pl-16" data-turn={message.id}>
      <h3 className="sr-only">你说</h3>

      {/* pills */}
      {(isSteer || parsed.intent) && (
        <div className="flex flex-wrap justify-end gap-1.5">
          {isSteer && (
            <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-[13px] font-medium text-accent-text">补充</span>
          )}
          {parsed.intent && (
            <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-[13px] font-medium text-accent-text">
              {INTENT_LABELS[parsed.intent] || parsed.intent}
            </span>
          )}
        </div>
      )}

      {/* quotes */}
      {parsed.quotes.length > 0 && (
        <ul aria-label="引用的内容" className="flex flex-col items-end gap-1.5">
          {parsed.quotes.map((q, i) => {
            const inner = (
              <>
                <button
                  type="button"
                  title="回到原文"
                  onClick={() => {
                    if (!q.messageId) {
                      toast("引用来自记忆卡，无对应原文");
                      return;
                    }
                    const el = document.querySelector(`[data-quote-source="${q.messageId}"]`) as HTMLElement | null;
                    if (!el) {
                      toast("当前对话中已无原回答");
                      return;
                    }
                    el.scrollIntoView({ behavior: "smooth", block: "center" });
                    el.classList.add("xz-quote-flash");
                    window.setTimeout(() => el.classList.remove("xz-quote-flash"), 2300);
                  }}
                  className={cls("flex max-w-full items-start gap-1.5 text-left text-[15px] leading-snug text-ink-2", q.comment && "px-2.5 pt-2")}
                >
                  <IconQuote size={14} className="mt-0.5 shrink-0 text-ink-3" />
                  <span className="min-w-0">
                    {q.card && (
                      <span className="mr-1.5 inline-block rounded-md bg-accent-soft px-1.5 py-0.5 align-middle text-[12px] font-medium text-accent-text">记忆卡</span>
                    )}
                    <span className="xz-clamp-3 align-middle">{q.text}</span>
                  </span>
                </button>
                {q.comment && (
                  <div className="px-2.5 pb-2 text-[16px] leading-[1.7] text-ink whitespace-pre-wrap">{q.comment}</div>
                )}
              </>
            );
            return q.comment ? (
              <li key={i} className="max-w-full rounded-[22px] bg-sunken p-1.5">
                <div className="rounded-[14px] bg-panel">{inner}</div>
              </li>
            ) : (
              <li key={i} className="max-w-full rounded-[14px] bg-panel px-3.5 py-2">{inner}</li>
            );
          })}
        </ul>
      )}

      {/* attachments */}
      {images.length > 0 && (
        <ul aria-label="图片" className="flex flex-wrap justify-end gap-2">
          {images.map((f, i) => (
            <li key={i}>
              <img
                src={fileUrl(f.path)}
                alt={f.filename}
                loading="lazy"
                onClick={() => showLightbox(fileUrl(f.path), f.filename)}
                className={cls(
                  "cursor-zoom-in rounded-2xl object-cover shadow-sm",
                  images.length === 1 ? "max-h-72 max-w-[min(18rem,70vw)]" : "size-28 sm:size-32"
                )}
              />
            </li>
          ))}
        </ul>
      )}
      {docs.length > 0 && (
        <ul aria-label="文件" className="flex flex-wrap justify-end gap-2">
          {docs.map((f, i) => (
            <li key={i}>
              <a
                href={fileUrl(f.path, true)}
                className="flex min-h-11 items-center gap-2 rounded-xl bg-sunken px-3 text-[14px] text-ink-2 hover:bg-selected"
                title={`下载 ${f.filename}`}
              >
                <span className="rounded bg-canvas px-1.5 py-0.5 text-[11px] font-semibold uppercase text-ink-3">
                  {(f.filename.split(".").pop() || "file").slice(0, 4)}
                </span>
                <span className="max-w-[12rem] truncate">{f.filename}</span>
                <IconDownload size={15} className="text-ink-3" />
              </a>
            </li>
          ))}
        </ul>
      )}

      {/* bubble / editor */}
      {editing ? (
        <div className="w-full max-w-full rounded-[22px] bg-raised p-2 shadow-float ring-1" style={{ ["--tw-ring-color" as any]: "var(--accent-line)" }}>
          <textarea
            autoFocus
            aria-label="修改后的消息"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={Math.min(10, Math.max(2, draft.split("\n").length))}
            className="w-full resize-none bg-transparent px-2.5 py-2 text-[17px] leading-[1.65] text-ink outline-none"
          />
          <div className="flex items-center justify-end gap-2 px-1 pb-1">
            <button
              type="button"
              className="min-h-9 rounded-[10px] px-3 text-[14px] text-ink-2 hover:bg-wash"
              onClick={() => setEditing(false)}
            >
              取消
            </button>
            <button
              type="button"
              disabled={disabled || !draft.trim()}
              className="min-h-9 rounded-[10px] bg-accent px-3.5 text-[14px] text-on-accent disabled:opacity-40"
              onClick={() => {
                onEdit?.(message.id, draft.trim());
                setEditing(false);
              }}
            >
              发送
            </button>
          </div>
        </div>
      ) : (
        parsed.text && (
          <div
            data-bubble
            className={cls(
              "max-w-full whitespace-pre-wrap break-words rounded-[22px] rounded-br-lg bg-sunken px-4 py-2.5 text-[17px] leading-[1.75] text-ink",
              praised && "praised-bubble"
            )}
          >
            {parsed.text}
          </div>
        )
      )}

      {/* praise chip */}
      {praised && (
        <span className="praise-chip inline-flex items-center gap-1 rounded-full bg-warn-soft px-2.5 py-1 text-[13px] font-medium text-warn-text">
          <span className="sr-only">{brandName}觉得这个问题</span>
          <IconSpark size={14} /> 问得好
        </span>
      )}

      {/* actions */}
      {!editing && (
        <div className="flex items-center gap-1 text-[13px] text-ink-3 transition-opacity md:opacity-0 md:group-hover/question:opacity-100 md:focus-within:opacity-100">
          <button
            type="button"
            title="复制这条消息"
            aria-label="复制这条消息"
            onClick={copyText}
            className="flex min-h-8 items-center gap-1 rounded-lg px-2 hover:bg-wash hover:text-ink-2"
          >
            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
            {copied ? "已复制" : "复制"}
          </button>
          {onEdit && !disabled && (
            <button
              type="button"
              title="修改"
              aria-label="修改这条消息"
              onClick={() => {
                setDraft(parsed.text);
                setEditing(true);
              }}
              className="flex min-h-8 items-center gap-1 rounded-lg px-2 hover:bg-wash hover:text-ink-2"
            >
              <IconPencil size={14} /> 修改
            </button>
          )}
          {versions && versions.length > 1 && onSwitchVersion && (
            <span role="group" aria-label="这条消息的版本" className="ml-1 inline-flex items-center gap-0.5 rounded-lg bg-panel px-1 py-0.5">
              <button
                type="button"
                aria-label="上一个版本"
                disabled={(versionIndex || 0) <= 0}
                onClick={() => onSwitchVersion(versions[(versionIndex || 0) - 1])}
                className="flex size-7 items-center justify-center rounded-md hover:bg-wash disabled:opacity-30"
              >
                <IconChevronLeft size={14} />
              </button>
              <span className="px-1 tabular-nums">{(versionIndex || 0) + 1} / {versions.length}</span>
              <button
                type="button"
                aria-label="下一个版本"
                disabled={(versionIndex || 0) >= versions.length - 1}
                onClick={() => onSwitchVersion(versions[(versionIndex || 0) + 1])}
                className="flex size-7 items-center justify-center rounded-md hover:bg-wash disabled:opacity-30"
              >
                <IconChevronRight size={14} />
              </button>
            </span>
          )}
          {message.createdAt && <time className="ml-1 hidden sm:inline">{fmtTime(message.createdAt)}</time>}
        </div>
      )}
    </div>
  );
}
