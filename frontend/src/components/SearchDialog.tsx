import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { chatPath, navigate } from "../lib/router";
import { fmtRelative } from "../lib/format";
import { useApp } from "../store";
import type { Chat } from "../types";
import { Dialog, Spinner } from "./ui";
import { IconSearch, IconX } from "./icons";

export function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const brandName = useApp((s) => s.site?.brandName || "TF AI");
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Chat[] | null>(null);
  const [searching, setSearching] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setQ("");
    setHits(null);
    setSearching(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const query = q.trim();
    if (!query) {
      setHits(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      try {
        const data = await api<{ hits: Chat[] }>(`/api/chats/search?q=${encodeURIComponent(query)}`);
        setHits(data.hits || []);
      } catch {
        setHits([]);
      }
      setSearching(false);
    }, 220);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [q, open]);

  const go = (id: string) => {
    navigate(chatPath(id));
    onClose();
  };

  return (
    <Dialog open={open} onClose={onClose} label="搜索对话">
      <div className="flex flex-col gap-3 p-1">
        <div className="flex items-center gap-2">
          <h2 className="text-[17px] font-semibold text-ink">搜索对话</h2>
          <button
            type="button"
            aria-label="关闭"
            title="关闭"
            onClick={onClose}
            className="ml-auto flex size-9 items-center justify-center rounded-lg text-ink-2 hover:bg-wash"
          >
            <IconX size={17} />
          </button>
        </div>
        <div className="relative">
          <IconSearch size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索对话的标题和内容"
            aria-label="搜索关键词"
            className="xz-input min-h-11 pl-9"
          />
        </div>
        <div className="max-h-[50dvh] min-h-[6rem] overflow-y-auto scroll-thin">
          {!q.trim() ? (
            <p className="px-1 py-3 text-[13.5px] text-ink-3">输入关键词搜索你的全部对话（标题和消息内容）。</p>
          ) : searching && hits === null ? (
            <div className="flex justify-center py-6 text-ink-3">
              <Spinner size={18} />
            </div>
          ) : hits && hits.length === 0 ? (
            <p className="px-1 py-3 text-[14px] text-ink-3">{searching ? "正在搜索…" : `未找到「${q.trim()}」`}</p>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {(hits || []).map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => go(c.id)}
                    className="flex w-full flex-col gap-0.5 rounded-xl px-3 py-2 text-left hover:bg-wash"
                  >
                    <span className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-[14.5px] text-ink">{c.title || "新对话"}</span>
                      <span className="shrink-0 text-[12px] text-ink-3">{fmtRelative(c.updatedAt)}</span>
                    </span>
                    {c.snippet && (
                      <span className="truncate text-[13px] text-ink-3">
                        {c.snippet.role === "user" ? "你：" : `${brandName}：`}
                        {c.snippet.text}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <p className="text-[12px] text-ink-3">提示：按 Ctrl/⌘ + K 可以随时打开搜索。</p>
      </div>
    </Dialog>
  );
}
