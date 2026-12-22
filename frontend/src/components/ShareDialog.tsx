import { useEffect, useState } from "react";
import { api } from "../api/client";
import { toast } from "../store";
import { Dialog, Spinner, Switch } from "./ui";
import { IconX } from "./icons";

interface ShareInfo {
  id: string;
  chatId: string;
  title: string;
  allowFork: boolean;
  createdAt: number;
}

export function ShareDialog({ chat, onClose }: { chat: { id: string; title: string }; onClose: () => void }) {
  const [loading, setLoading] = useState(true);
  const [share, setShare] = useState<ShareInfo | null>(null);
  const [allowFork, setAllowFork] = useState(true);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api<{ share: ShareInfo | null }>(`/api/chats/${encodeURIComponent(chat.id)}/share`)
      .then((d) => {
        if (cancelled) return;
        setShare(d.share);
        setAllowFork(d.share ? d.share.allowFork : true);
      })
      .catch((e: any) => toast(e?.message || "加载分享信息失败", { danger: true }))
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [chat.id]);

  const link = share ? `${window.location.origin}/s/${share.id}` : "";

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      toast("分享链接已复制");
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast("复制失败，请手动选中复制", { danger: true });
    }
  };

  const createShare = async () => {
    setBusy(true);
    try {
      const s = await api<ShareInfo>(`/api/chats/${encodeURIComponent(chat.id)}/share`, { body: { allowFork } });
      setShare(s);
      setAllowFork(s.allowFork);
      toast("分享链接已生成");
    } catch (e: any) {
      toast(e?.message || "生成失败", { danger: true });
    } finally {
      setBusy(false);
    }
  };

  const toggleFork = async (v: boolean) => {
    setAllowFork(v);
    if (!share) return;
    try {
      const s = await api<ShareInfo>(`/api/shares/${encodeURIComponent(share.id)}`, { method: "PATCH", body: { allowFork: v } });
      setShare(s);
    } catch (e: any) {
      toast(e?.message || "保存失败", { danger: true });
      setAllowFork(!v);
    }
  };

  const revoke = async () => {
    if (!share) return;
    setBusy(true);
    try {
      await api(`/api/shares/${encodeURIComponent(share.id)}`, { method: "DELETE" });
      setShare(null);
      toast("已撤销分享链接");
    } catch (e: any) {
      toast(e?.message || "撤销失败", { danger: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={onClose} label="分享对话">
      <div className="flex flex-col gap-3 p-1">
        <div className="flex items-center">
          <h2 className="text-[17px] font-semibold text-ink">分享对话</h2>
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
        <p className="text-[13.5px] text-ink-3">「{chat.title || "新对话"}」</p>
        {loading ? (
          <div className="flex justify-center py-6 text-ink-3">
            <Spinner size={20} />
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <Switch checked={allowFork} onChange={toggleFork} label="允许登录用户导入副本并继续对话" />
              <span className="text-[14px] text-ink">允许登录用户导入副本并继续对话</span>
            </div>
            {share ? (
              <>
                <div>
                  <div className="xz-label">分享链接</div>
                  <div className="flex gap-2">
                    <input
                      readOnly
                      value={link}
                      aria-label="分享链接"
                      className="xz-input min-w-0 flex-1 font-mono text-[12.5px]"
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <button
                      type="button"
                      onClick={copy}
                      className="min-h-11 shrink-0 rounded-[10px] bg-accent px-3.5 text-[14.5px] text-on-accent hover:bg-accent-hover"
                    >
                      {copied ? "已复制" : "复制链接"}
                    </button>
                  </div>
                  <div className="xz-hint">
                    拿到链接的人无需登录即可查看当前对话内容（分享时的快照）；开启「继续对话」时，登录的人可以导入一份副本到自己名下继续提问。
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={createShare}
                    className="min-h-10 rounded-[10px] bg-sunken px-3.5 text-[14px] text-ink hover:bg-selected disabled:opacity-60"
                  >
                    更新为最新内容
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={revoke}
                    className="min-h-10 rounded-[10px] px-3.5 text-[14px] text-danger hover:bg-danger-soft disabled:opacity-60"
                  >
                    撤销分享
                  </button>
                </div>
              </>
            ) : (
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy}
                  onClick={createShare}
                  className="min-h-11 rounded-[10px] bg-accent px-4 text-[15px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60"
                >
                  {busy ? "生成中…" : "生成分享链接"}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
