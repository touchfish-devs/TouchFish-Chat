import { useEffect, useState } from "react";
import { api } from "../api/client";
import { fmtDateTime } from "../lib/format";
import { toast, useApp } from "../store";
import { MarkdownHtml } from "./AssistantBlocks";
import { Dialog } from "./ui";
import { IconX } from "./icons";

export function AccountModal() {
  const open = useApp((s) => s.accountOpen);
  const setUi = useApp((s) => s.setUi);
  const user = useApp((s) => s.user);
  const setUser = useApp((s) => s.setUser);
  const [name, setName] = useState("");
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [newPw2, setNewPw2] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open && user) {
      setName(user.displayName || user.username);
      setOldPw("");
      setNewPw("");
      setNewPw2("");
    }
  }, [open]);

  if (!open || !user) return null;
  const close = () => setUi({ accountOpen: false });

  const saveName = async () => {
    if (!name.trim()) {
      toast("显示名称不能为空", { danger: true });
      return;
    }
    try {
      const res = await api<{ displayName: string }>("/auth/name", { body: { displayName: name.trim() } });
      setUser({ ...user, displayName: res.displayName });
      toast("已保存显示名称");
    } catch (e: any) {
      toast(e?.message || "保存失败", { danger: true });
    }
  };

  const savePw = async () => {
    if (newPw.length < 8) {
      toast("新密码至少 8 位", { danger: true });
      return;
    }
    if (newPw !== newPw2) {
      toast("两次输入的新密码不一致", { danger: true });
      return;
    }
    setBusy(true);
    try {
      await api("/auth/password", { body: { oldPassword: oldPw, newPassword: newPw } });
      toast("密码已修改");
      setOldPw("");
      setNewPw("");
      setNewPw2("");
    } catch (e: any) {
      toast(e?.message || "修改失败", { danger: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={close} label="账号设置">
      <div className="flex flex-col gap-4 p-1">
        <div className="flex items-center">
          <h2 className="text-[18px] font-semibold text-ink">账号设置</h2>
          <button type="button" aria-label="关闭" onClick={close} className="ml-auto flex size-9 items-center justify-center rounded-lg text-ink-2 hover:bg-wash">
            <IconX size={18} />
          </button>
        </div>

        <div>
          <div className="text-[13px] text-ink-3">账号</div>
          <div className="mt-1 flex items-center gap-2 text-[15px] text-ink">
            <span className="font-medium">{user.username}</span>
            <span className="rounded-full bg-panel px-2 py-0.5 text-[12.5px] text-ink-2">{user.role === "admin" ? "管理员" : "同学"}</span>
          </div>
          <div className="mt-0.5 text-[12.5px] text-ink-3">创建于 {fmtDateTime(user.createdAt)}</div>
        </div>

        <div>
          <label className="xz-label" htmlFor="acc-name">显示名称</label>
          <div className="flex gap-2">
            <input id="acc-name" className="xz-input" value={name} maxLength={32} onChange={(e) => setName(e.target.value)} />
            <button type="button" className="min-h-11 shrink-0 rounded-[10px] bg-accent px-4 text-[15px] text-on-accent" onClick={saveName}>
              保存
            </button>
          </div>
        </div>

        <div className="border-t pt-4" style={{ borderColor: "var(--line)" }}>
          <div className="mb-2 text-[15px] font-medium text-ink">修改密码</div>
          <div className="flex flex-col gap-2">
            <input className="xz-input" type="password" placeholder="当前密码" value={oldPw} onChange={(e) => setOldPw(e.target.value)} autoComplete="current-password" />
            <input className="xz-input" type="password" placeholder="新密码（至少 8 位）" value={newPw} onChange={(e) => setNewPw(e.target.value)} autoComplete="new-password" />
            <input className="xz-input" type="password" placeholder="再输一遍新密码" value={newPw2} onChange={(e) => setNewPw2(e.target.value)} autoComplete="new-password" />
            <div className="flex justify-end">
              <button
                type="button"
                disabled={busy || !oldPw || !newPw}
                onClick={savePw}
                className="min-h-11 rounded-[10px] bg-accent px-4 text-[15px] text-on-accent disabled:opacity-50"
              >
                {busy ? "正在保存…" : "修改密码"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

export function NoticesDialog() {
  const open = useApp((s) => s.noticesOpen);
  const setUi = useApp((s) => s.setUi);
  const notices = useApp((s) => s.notices.notices);
  const loadNotices = useApp((s) => s.loadNotices);

  useEffect(() => {
    if (!open) return;
    loadNotices().catch(() => {});
    if (notices.length) {
      api("/api/notices/read", { body: { upTo: notices[0].id } })
        .then(() => loadNotices())
        .catch(() => {});
    }
  }, [open]);

  if (!open) return null;
  return (
    <Dialog open onClose={() => setUi({ noticesOpen: false })} label="通知">
      <div className="flex flex-col gap-3 p-1">
        <div className="flex items-center">
          <h2 className="text-[18px] font-semibold text-ink">通知与公告</h2>
          <button
            type="button"
            aria-label="关闭"
            onClick={() => setUi({ noticesOpen: false })}
            className="ml-auto flex size-9 items-center justify-center rounded-lg text-ink-2 hover:bg-wash"
          >
            <IconX size={18} />
          </button>
        </div>
        {notices.length === 0 ? (
          <p className="py-4 text-[14px] text-ink-3">暂无通知</p>
        ) : (
          <ul className="flex max-h-[60dvh] flex-col gap-2 overflow-y-auto scroll-thin">
            {notices.map((n) => (
              <li key={n.id} className="rounded-2xl bg-panel px-3.5 py-3">
                <div className="flex items-center gap-2">
                  <span className="text-[15px] font-medium text-ink">{n.title}</span>
                  {n.broadcast && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11.5px] text-accent-text">全体</span>}
                  <span className="ml-auto shrink-0 text-[12px] text-ink-3">{fmtDateTime(n.at)}</span>
                </div>
                <div className="mt-1 text-[14px] leading-relaxed text-ink-2"><MarkdownHtml text={n.body} /></div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
