import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { cls } from "../lib/format";
import { useApp } from "../store";
import type { ManualBlock, ManualTab } from "../types";
import { MarkdownHtml } from "./AssistantBlocks";
import { Logo } from "./Logo";
import { Dialog } from "./ui";
import { IconArrowLeft, IconArrowRight, IconX } from "./icons";

export function ManualCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-panel px-4 py-3.5">
      {title && <div className="text-[15px] font-semibold text-ink">{title}</div>}
      <div className={cls("text-[14.5px] leading-relaxed text-ink-2", title && "mt-1")}>{children}</div>
    </div>
  );
}

function ManualBlockText({ text }: { text: string }) {
  const isHeading = /^#{1,6}\s/.test((text || "").trim());
  if (isHeading) {
    return <MarkdownHtml text={text} className="xz-manual-heading" />;
  }
  return <p className="text-[15px] leading-relaxed text-ink-2"><MarkdownHtml text={text} inline /></p>;
}

/** Renders the blocks of one manual tab; shared by the manual dialog and the admin preview. */
export function ManualBlocks({ blocks }: { blocks: ManualBlock[] }) {
  return (
    <div className="flex flex-col gap-4">
      {blocks.map((blk, i) => {
        if (!blk || typeof blk !== "object") return null;
        if (blk.type === "para") {
          return <ManualBlockText key={i} text={String(blk.text || "")} />;
        }
        if (blk.type === "card") {
          return (
            <ManualCard key={i} title={String(blk.title || "")}>
              <MarkdownHtml text={String(blk.text || "")} className="text-[14.5px] leading-relaxed text-ink-2" />
            </ManualCard>
          );
        }
        if (blk.type === "cards") {
          return (
            <div key={i} className="grid gap-3 sm:grid-cols-2">
              {(blk.items || []).map((it, j) => (
                <ManualCard key={j} title={String(it.title || "")}>
                  <MarkdownHtml text={String(it.text || "")} className="text-[14.5px] leading-relaxed text-ink-2" />
                </ManualCard>
              ))}
            </div>
          );
        }
        return null;
      })}
    </div>
  );
}

export function ManualTabContent({ tabs, tab }: { tabs: ManualTab[]; tab: number }) {
  const t = tabs[tab] || tabs[0];
  if (!t) {
    return <p className="py-8 text-center text-[15px] text-ink-3">手册暂无内容。</p>;
  }
  return (
    <div key={tab} className="rise">
      <ManualBlocks blocks={t.blocks || []} />
    </div>
  );
}

export function ManualDialog() {
  const open = useApp((s) => s.manualOpen);
  const tabRaw = useApp((s) => s.manualTab);
  const visitor = useApp((s) => s.manualVisitor);
  const close = useApp((s) => s.closeManual);
  const setTab = useApp((s) => s.setManualTab);
  const user = useApp((s) => s.user);
  const site = useApp((s) => s.site);
  const brandName = site?.brandName || "TF AI";
  const tabs: ManualTab[] = site?.manual?.tabs?.length ? site.manual.tabs : [];
  const tab = Math.min(Math.max(0, tabRaw), Math.max(0, tabs.length - 1));
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    const el = tabRefs.current[tab];
    if (el) setIndicator({ left: el.offsetLeft, width: el.offsetWidth });
  }, [tab, open, tabs.length, brandName]);

  const finish = async () => {
    if (!visitor && user && !user.guideRead) {
      try {
        await api("/auth/guide-read", { method: "POST" });
        useApp.getState().setUser({ ...user, guideRead: 1 });
      } catch {}
    }
    close();
  };

  if (!open) return null;
  const total = tabs.length;
  return (
    <Dialog open onClose={finish} variant="wide" label={`${brandName}使用手册`}>
      <div className="flex h-14 shrink-0 items-center gap-2 border-b px-4 sm:px-5" style={{ borderColor: "var(--line)" }}>
        <Logo size={26} />
        <span className="min-w-0 truncate text-[16px] font-semibold text-ink">{brandName}使用手册</span>
        <button
          type="button"
          aria-label="关闭"
          onClick={finish}
          className="ml-auto flex size-10 items-center justify-center rounded-lg text-ink-2 hover:bg-wash"
        >
          <IconX size={19} />
        </button>
      </div>
      <div className="shrink-0 border-b px-5 pb-3 pt-3.5" style={{ borderColor: "var(--line)" }}>
        <div role="tablist" aria-label="手册目录" className="relative inline-flex max-w-full gap-1 overflow-x-auto scroll-thin rounded-full bg-panel p-1">
          <span
            className="sliding-mark pointer-events-none absolute bottom-1 left-0 top-1 rounded-full bg-canvas shadow-sm"
            style={{ width: indicator.width, transform: `translateX(${indicator.left}px)`, transition: "transform .24s cubic-bezier(.16,1,.3,1), width .24s cubic-bezier(.16,1,.3,1)" }}
          />
          {tabs.map((t, i) => (
            <button
              key={`${i}-${t.title}`}
              ref={(el) => { tabRefs.current[i] = el; }}
              type="button"
              role="tab"
              aria-selected={tab === i}
              onClick={() => setTab(i)}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight") setTab((i + 1) % Math.max(1, total));
                if (e.key === "ArrowLeft") setTab((i + Math.max(1, total) - 1) % Math.max(1, total));
              }}
              className={cls("relative z-10 min-h-9 whitespace-nowrap rounded-full px-3.5 text-[14.5px] transition-colors", tab === i ? "font-medium text-ink" : "text-ink-2 hover:text-ink")}
            >
              {t.title}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-5 pb-8 pt-7 sm:px-7">
        <ManualTabContent tabs={tabs} tab={tab} />
      </div>
      <div className="flex shrink-0 items-center justify-between gap-3 border-t px-5 py-3" style={{ borderColor: "var(--line)" }}>
        <span className="text-[13.5px] tabular-nums text-ink-3">{total ? tab + 1 : 0} / {total}</span>
        <div className="flex items-center gap-2">
          {tab > 0 && (
            <button
              type="button"
              onClick={() => setTab(tab - 1)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-[10px] px-3.5 text-[15px] text-ink-2 hover:bg-wash"
            >
              <IconArrowLeft size={16} /> 上一页
            </button>
          )}
          {tab < total - 1 ? (
            <button
              type="button"
              onClick={() => setTab(tab + 1)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-[10px] bg-accent px-4 text-[15px] font-medium text-on-accent hover:bg-accent-hover"
            >
              下一页 <IconArrowRight size={16} />
            </button>
          ) : (
            <button
              type="button"
              onClick={finish}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-[10px] bg-accent px-4 text-[15px] font-medium text-on-accent hover:bg-accent-hover"
            >
              {visitor ? "关闭" : "开始使用"}
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
