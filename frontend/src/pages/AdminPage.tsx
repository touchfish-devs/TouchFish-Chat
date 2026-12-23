import { useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "../api/client";
import { AssistantBlocks, MarkdownHtml } from "../components/AssistantBlocks";
import { PageDialog, type PageNode, type PageStackEntry } from "../components/chat/PageDialog";
import { parseBlocks } from "../lib/blocks";
import { ConfirmDialog, Dialog, Switch, Spinner } from "../components/ui";
import { IconArrowLeft, IconRefresh, IconX } from "../components/icons";
import { cls, fmtDate, fmtDateTime, fmtMoney, fmtTokens, fmtYuanSigned, microToYuanStr, parseYuanToMicro, topPercent } from "../lib/format";
import { chatPath, navigate } from "../lib/router";
import { toast, useApp } from "../store";
import { parseUserParts } from "../lib/msg";
import { ManualBlocks } from "../components/ManualDialog";
import { Logo } from "../components/Logo";
import type { ManualBlock, ManualTab } from "../types";

type AdminTab = "users" | "models" | "site" | "audit" | "feedback" | "notices" | "invites" | "redeem" | "auth" | "skills";

const TABS: { id: AdminTab; label: string }[] = [
  { id: "users", label: "用户与余额" },
  { id: "models", label: "模型与接口" },
  { id: "site", label: "站点与手册" },
  { id: "audit", label: "审计" },
  { id: "feedback", label: "反馈与上报" },
  { id: "notices", label: "公告" },
  { id: "invites", label: "邀请码" },
  { id: "redeem", label: "兑换码" },
  { id: "auth", label: "登录认证" },
  { id: "skills", label: "Skills" },
];

interface AdminUser {
  username: string;
  displayName: string;
  role: string;
  balance: number;
  disabled: boolean;
  disabledReason: string;
  createdAt: number;
  chatCount: number;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number };
  spend: { costToday: number; chargedToday: number; costTotal: number; chargedTotal: number };
}

export function AdminPage() {
  const user = useApp((s) => s.user);
  const [tab, setTab] = useState<AdminTab>("users");
  const [auditUser, setAuditUser] = useState<string>("");
  const [tick, setTick] = useState(0);

  if (!user || user.role !== "admin") {
    return (
      <div className="flex h-full flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <h1 className="text-[18px] font-semibold text-ink">账号管理</h1>
        <p className="text-[14.5px] text-ink-3">只有管理员可以查看这个页面。</p>
        <button type="button" className="mt-2 min-h-10 rounded-[10px] bg-sunken px-4 text-[14.5px] text-ink hover:bg-selected" onClick={() => navigate("/")}>
          返回对话
        </button>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 px-4 sm:px-6 md:h-[60px]">
        <button type="button" onClick={() => navigate("/")} title="返回对话" aria-label="返回对话" className="flex size-10 items-center justify-center rounded-lg text-ink-2 hover:bg-sunken md:hidden">
          <IconArrowLeft size={19} />
        </button>
        <h1 className="text-[16px] font-semibold text-ink">账号管理</h1>
        <button
          type="button"
          onClick={() => setTick((t) => t + 1)}
          className="ml-auto inline-flex min-h-10 items-center gap-1.5 rounded-[10px] bg-sunken px-3.5 text-[14px] text-ink hover:bg-selected"
        >
          <IconRefresh size={15} /> 刷新
        </button>
      </header>
      <div className="shrink-0 px-4 sm:px-6">
        <div className="mx-auto w-full max-w-[68rem]">
          <div className="xz-seg scroll-thin max-w-full overflow-x-auto" role="tablist" aria-label="管理分类">
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        <div className="mx-auto w-full max-w-[68rem] px-4 pb-16 pt-4 sm:px-6">
          {tab === "users" && <UsersTab tick={tick} onAudit={(u) => { setAuditUser(u); setTab("audit"); }} />}
          {tab === "models" && <ModelsTab tick={tick} />}
          {tab === "site" && <SiteTab />}
          {tab === "audit" && <AuditTab initialUser={auditUser} tick={tick} />}
          {tab === "feedback" && <FeedbackTab tick={tick} onAudit={(u) => { setAuditUser(u); setTab("audit"); }} />}
          {tab === "notices" && <NoticesTab tick={tick} />}
          {tab === "invites" && <InvitesTab tick={tick} />}
          {tab === "redeem" && <RedeemTab tick={tick} />}
          {tab === "auth" && <AuthTab />}
          {tab === "skills" && <SkillsTab />}
        </div>
      </div>
    </div>
  );
}

// ===========================================================================
// Users & balance
// ===========================================================================

function UsersTab({ tick, onAudit }: { tick: number; onAudit: (username: string) => void }) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [usage, setUsage] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [localTick, setLocalTick] = useState(0);
  const [addOpen, setAddOpen] = useState(false);
  const [balanceFor, setBalanceFor] = useState<AdminUser | null>(null);
  const [resetFor, setResetFor] = useState<AdminUser | null>(null);
  const [disableFor, setDisableFor] = useState<AdminUser | null>(null);
  const [roleFor, setRoleFor] = useState<AdminUser | null>(null);
  const [q2, setQ2] = useState("");

  const load = () => {
    setLoading(true);
    api<any>("/api/admin/users")
      .then((data) => {
        setUsers(data.users || []);
        setUsage(data.usage || {});
      })
      .catch((e: any) => toast(e?.message || "加载失败", { danger: true }))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    load();
  }, [tick, localTick]);

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (!query) return users;
    return users.filter((u) => u.username.toLowerCase().includes(query) || (u.displayName || "").toLowerCase().includes(query));
  }, [users, q]);

  const refresh = () => setLocalTick((t) => t + 1);

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <input className="xz-input min-h-10 max-w-[18rem] flex-1 py-1.5 text-[14px]" placeholder="搜用户名、名称" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="text-[13px] text-ink-3">{filtered.length} / {users.length} 个账号</span>
        <button type="button" onClick={() => setAddOpen(true)} className="ml-auto min-h-10 rounded-[10px] bg-accent px-4 text-[14.5px] font-medium text-on-accent hover:bg-accent-hover">
          添加账号
        </button>
      </div>
      <p className="mt-1.5 text-[12.5px] text-ink-3">用量按北京时间每日清零；成本按管理员填写的成本价计算，每次调用按 成本价 × 售价倍率 从余额扣除，余额用完即暂停使用。</p>

      {loading && !users.length ? (
        <div className="flex justify-center py-12 text-ink-3"><Spinner size={22} /></div>
      ) : (
        <div className="mt-3 overflow-x-auto scroll-thin rounded-2xl bg-panel">
          <table className="xz-table min-w-[62rem]">
            <thead>
              <tr>
                <th>账号</th>
                <th>角色</th>
                <th>余额</th>
                <th>状态</th>
                <th>今日用量</th>
                <th className="sr-only">操作</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((u) => {
                const tn = u.usage || { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
                const total = (tn.inputTokens || 0) + (tn.outputTokens || 0);
                const pct = topPercent(tn.cacheReadTokens || 0, tn.inputTokens || 0);
                return (
                  <tr key={u.username}>
                    <td>
                      <div className="font-medium text-ink">{u.displayName || u.username}</div>
                      <div className="text-[12.5px] text-ink-3">{u.username} · 创建于 {fmtDate(u.createdAt)} · {u.chatCount} 个对话</div>
                    </td>
                    <td>
                      <span className={cls("rounded-full px-2 py-0.5 text-[12.5px]", u.role === "admin" ? "bg-accent-soft text-accent-text" : "bg-sunken text-ink-2")}>
                        {u.role === "admin" ? "管理员" : "学生"}
                      </span>
                    </td>
                    <td>
                      <span className={cls("tabular-nums font-medium", u.balance <= 0 ? "text-danger" : "text-ink")}>{fmtMoney(u.balance)}</span>
                    </td>
                    <td>
                      <span className="inline-flex items-center gap-1.5 text-[13.5px]">
                        <span className={cls("size-2 rounded-full", u.disabled ? "bg-danger" : "bg-ok")} />
                        {u.disabled ? <span title={`停用原因：${u.disabledReason}`}>已停用</span> : "正常"}
                      </span>
                    </td>
                    <td>
                      <div className="text-[13.5px] text-ink" title={`${total} tokens`}>{fmtTokens(total)}</div>
                      <div className="text-[12px] text-ink-3">
                        输入 {fmtTokens(tn.inputTokens)}（缓存命中 {pct}%）· 输出 {fmtTokens(tn.outputTokens)}
                      </div>
                      <div className="text-[12px] text-ink-3">
                        成本 今日 {fmtMoney(u.spend.costToday)} · 累计 {fmtMoney(u.spend.costTotal)} · 已收 {fmtMoney(u.spend.chargedTotal)}
                      </div>
                    </td>
                    <td>
                      <div className="flex flex-wrap justify-end gap-1">
                        <button type="button" className="min-h-8 rounded-lg bg-sunken px-2.5 text-[13px] text-ink hover:bg-selected" onClick={() => setBalanceFor(u)}>
                          调余额
                        </button>
                        <button type="button" className="min-h-8 rounded-lg px-2.5 text-[13px] text-ink-2 hover:bg-selected" onClick={() => setResetFor(u)}>
                          重置密码
                        </button>
                        <button type="button" className="min-h-8 rounded-lg px-2.5 text-[13px] text-ink-2 hover:bg-selected" onClick={() => setRoleFor(u)}>
                          {u.role === "admin" ? "取消管理员" : "设为管理员"}
                        </button>
                        <button
                          type="button"
                          disabled={u.username === "admin"}
                          title={u.username === "admin" ? "不能停用自己的账号" : undefined}
                          className="min-h-8 rounded-lg px-2.5 text-[13px] text-ink-2 hover:bg-selected disabled:opacity-40"
                          onClick={() => setDisableFor(u)}
                        >
                          {u.disabled ? "恢复" : "停用"}
                        </button>
                        <button type="button" className="min-h-8 rounded-lg px-2.5 text-[13px] text-accent-text hover:bg-selected" onClick={() => onAudit(u.username)}>
                          查看会话
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[14px] text-ink-3">没有匹配的账号</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {addOpen && (
        <AddAccountDialog
          onClose={() => setAddOpen(false)}
          onSaved={() => {
            setAddOpen(false);
            refresh();
          }}
        />
      )}
      {balanceFor && (
        <BalanceDialog
          user={balanceFor}
          onClose={() => setBalanceFor(null)}
          onSaved={() => {
            setBalanceFor(null);
            refresh();
          }}
        />
      )}
      {resetFor && (
        <ResetPasswordDialog
          user={resetFor}
          onClose={() => setResetFor(null)}
          onSaved={() => {
            setResetFor(null);
            refresh();
          }}
        />
      )}
      <ConfirmDialog
        open={!!roleFor}
        title={
          roleFor
            ? roleFor.role === "admin"
              ? `取消 ${roleFor.displayName || roleFor.username} 的管理员身份？`
              : `把 ${roleFor.displayName || roleFor.username} 设为管理员？`
            : ""
        }
        message={
          roleFor
            ? roleFor.role === "admin"
              ? "取消后对方将无法再进入账号管理页，已登录的会话会在下次请求时生效。"
              : "管理员可以进入「账号管理」：管理用户与余额、配置模型与接口、编辑站点与手册、查看所有用户的会话（审计）、发布公告和邀请码。"
            : ""
        }
        confirmText={roleFor ? (roleFor.role === "admin" ? "取消管理员" : "设为管理员") : "确定"}
        onCancel={() => setRoleFor(null)}
        onConfirm={async () => {
          if (!roleFor) return;
          const nextRole = roleFor.role === "admin" ? "student" : "admin";
          try {
            await api(`/api/admin/users/${encodeURIComponent(roleFor.username)}`, { method: "PATCH", body: { role: nextRole } });
            toast(nextRole === "admin" ? `已把 ${roleFor.displayName || roleFor.username} 设为管理员` : "已取消管理员身份");
          } catch (e: any) {
            toast(e?.message || "操作失败", { danger: true });
          }
          setRoleFor(null);
          refresh();
        }}
      />
      {disableFor && (
        <DisableDialog
          user={disableFor}
          onClose={() => setDisableFor(null)}
          onSaved={() => {
            setDisableFor(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function AddAccountDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("student");
  const [balanceYuan, setBalanceYuan] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setError(null);
    if (!/^[A-Za-z0-9_-]{2,32}$/.test(username.trim())) {
      setError("用户名为 2–32 位字母、数字、下划线或短横线");
      return;
    }
    if (password.length < 8) {
      setError("初始密码至少 8 位");
      return;
    }
    let balance = 0;
    if (balanceYuan.trim()) {
      const m = parseYuanToMicro(balanceYuan);
      if (m === null || m < 0) {
        setError("余额格式不正确");
        return;
      }
      balance = m;
    }
    setBusy(true);
    try {
      await api("/api/admin/users", { body: { username: username.trim(), displayName: displayName.trim() || username.trim(), password, role, balance } });
      toast("账号已添加");
      onSaved();
    } catch (e: any) {
      setError(e?.message || "添加失败");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} label="添加账号">
      <div className="flex flex-col gap-3 p-1">
        <h2 className="text-[17px] font-semibold text-ink">添加账号</h2>
        <div>
          <label className="xz-label" htmlFor="aa-username">用户名（登录用）</label>
          <input id="aa-username" className="xz-input" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="例如 zhangsan" />
        </div>
        <div>
          <label className="xz-label" htmlFor="aa-name">显示名称</label>
          <input id="aa-name" className="xz-input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="例如同学的名字" />
        </div>
        <div>
          <label className="xz-label" htmlFor="aa-pw">初始密码</label>
          <input id="aa-pw" className="xz-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="至少 8 位" autoComplete="new-password" />
          <div className="xz-hint">告诉同学后，请他在「账号设置」里自行修改</div>
        </div>
        <div>
          <label className="xz-label" htmlFor="aa-role">角色</label>
          <select id="aa-role" className="xz-input" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="student">学生</option>
            <option value="admin">管理员</option>
          </select>
        </div>
        <div>
          <label className="xz-label" htmlFor="aa-bal">初始余额（元，选填）</label>
          <input id="aa-bal" className="xz-input" value={balanceYuan} onChange={(e) => setBalanceYuan(e.target.value)} placeholder="例如 10" inputMode="decimal" />
        </div>
        {error && <div role="alert" className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-[14px] text-danger-text">{error}</div>}
        <div className="flex justify-end gap-2">
          <button type="button" className="min-h-11 rounded-[10px] bg-sunken px-4 text-[15px] text-ink hover:bg-selected" onClick={onClose}>取消</button>
          <button type="button" disabled={busy} className="min-h-11 rounded-[10px] bg-accent px-4 text-[15px] text-on-accent disabled:opacity-60" onClick={submit}>添加</button>
        </div>
      </div>
    </Dialog>
  );
}

function BalanceDialog({ user, onClose, onSaved }: { user: AdminUser; onClose: () => void; onSaved: () => void }) {
  const [amount, setAmount] = useState("");
  const [kind, setKind] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setError(null);
    const micro = parseYuanToMicro(amount);
    if (micro === null || micro === 0) {
      setError("金额要是不为 0 的数，扣钱写负数");
      return;
    }
    if (!kind) {
      setError("选一下是充值还是调整");
      return;
    }
    setBusy(true);
    try {
      await api(`/api/admin/users/${encodeURIComponent(user.username)}/balance`, { body: { amount: micro, kind, note: note.trim() } });
      toast("余额已调整");
      onSaved();
    } catch (e: any) {
      setError(e?.message || "调整失败");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} label={`调整 ${user.username} 的余额`}>
      <div className="flex flex-col gap-3 p-1">
        <h2 className="text-[17px] font-semibold text-ink">调整 {user.displayName || user.username} 的余额</h2>
        <p className="text-[14px] text-ink-3">现在余额 {fmtMoney(user.balance)}。</p>
        <div>
          <label className="xz-label" htmlFor="bd-amount">金额（元）</label>
          <input id="bd-amount" className="xz-input" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="加钱写正数，扣钱写负数，比如 -2.5" inputMode="decimal" />
        </div>
        <div>
          <label className="xz-label" htmlFor="bd-kind">类型</label>
          <select id="bd-kind" className="xz-input" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">选一个…</option>
            <option value="topup">充值（收到了钱）</option>
            <option value="adjust">调整（补偿、更正）</option>
          </select>
        </div>
        <div>
          <label className="xz-label" htmlFor="bd-note">备注</label>
          <input id="bd-note" className="xz-input" maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} placeholder="对方在「余额与明细」里能看到" />
        </div>
        {error && <div role="alert" className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-[14px] text-danger-text">{error}</div>}
        <div className="flex justify-end gap-2">
          <button type="button" className="min-h-11 rounded-[10px] bg-sunken px-4 text-[15px] text-ink hover:bg-selected" onClick={onClose}>取消</button>
          <button type="button" disabled={busy} className="min-h-11 rounded-[10px] bg-accent px-4 text-[15px] text-on-accent disabled:opacity-60" onClick={submit}>确定</button>
        </div>
      </div>
    </Dialog>
  );
}

function ResetPasswordDialog({ user, onClose, onSaved }: { user: AdminUser; onClose: () => void; onSaved: () => void }) {
  const [pw, setPw] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (pw.length < 8) {
      setError("新密码至少 8 位");
      return;
    }
    try {
      await api(`/api/admin/users/${encodeURIComponent(user.username)}`, { method: "PATCH", body: { password: pw } });
      toast("密码已重置");
      onSaved();
    } catch (e: any) {
      setError(e?.message || "重置失败");
    }
  };
  return (
    <Dialog open onClose={onClose} label="重置密码">
      <div className="flex flex-col gap-3 p-1">
        <h2 className="text-[17px] font-semibold text-ink">重置 {user.displayName || user.username} 的密码</h2>
        <p className="text-[14px] text-ink-3">重置后，该账号在其他设备上的登录会失效。</p>
        <div>
          <label className="xz-label" htmlFor="rp-pw">新密码</label>
          <input id="rp-pw" type="password" className="xz-input" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="至少 8 位" autoComplete="new-password" />
        </div>
        {error && <div role="alert" className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-[14px] text-danger-text">{error}</div>}
        <div className="flex justify-end gap-2">
          <button type="button" className="min-h-11 rounded-[10px] bg-sunken px-4 text-[15px] text-ink hover:bg-selected" onClick={onClose}>取消</button>
          <button type="button" className="min-h-11 rounded-[10px] bg-accent px-4 text-[15px] text-on-accent" onClick={submit}>重置密码</button>
        </div>
      </div>
    </Dialog>
  );
}

function DisableDialog({ user, onClose, onSaved }: { user: AdminUser; onClose: () => void; onSaved: () => void }) {
  const [reason, setReason] = useState("");
  const submit = async () => {
    try {
      if (user.disabled) {
        await api(`/api/admin/users/${encodeURIComponent(user.username)}`, { method: "PATCH", body: { disabled: false } });
        toast("已恢复账号");
      } else {
        await api(`/api/admin/users/${encodeURIComponent(user.username)}`, { method: "PATCH", body: { disabled: true, disabledReason: reason.trim() } });
        toast("已停用账号");
      }
      onSaved();
    } catch (e: any) {
      toast(e?.message || "操作失败", { danger: true });
    }
  };
  return (
    <Dialog open onClose={onClose} label={user.disabled ? "恢复账号" : "停用账号"}>
      <div className="flex flex-col gap-3 p-1">
        <h2 className="text-[17px] font-semibold text-ink">{user.disabled ? `恢复 ${user.displayName || user.username} 的账号？` : `停用 ${user.displayName || user.username} 的账号？`}</h2>
        {user.disabled ? (
          <p className="text-[14.5px] leading-relaxed text-ink-2">恢复后该同学可以重新登录。</p>
        ) : (
          <>
            <p className="text-[14.5px] leading-relaxed text-ink-2">停用后该同学将无法登录，已登录的设备也会退出。数据会保留。</p>
            <div>
              <label className="xz-label" htmlFor="dd-reason">停用原因</label>
              <input id="dd-reason" className="xz-input" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="同学登录时会看到" />
            </div>
          </>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="min-h-11 rounded-[10px] bg-sunken px-4 text-[15px] text-ink hover:bg-selected" onClick={onClose}>取消</button>
          <button type="button" className={cls("min-h-11 rounded-[10px] px-4 text-[15px]", user.disabled ? "bg-accent text-on-accent" : "bg-danger text-on-danger")} onClick={submit}>
            {user.disabled ? "恢复" : "停用"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

// ===========================================================================
// Models & providers
// ===========================================================================

interface AdminProvider {
  id: string;
  name: string;
  type: string;
  baseUrl: string;
  hasKey: boolean;
  apiKeyHint: string;
  markup?: string;
}

interface AdminModel {
  id: string;
  label: string;
  providerId: string;
  providerName: string;
  providerType: string;
  upstreamName: string;
  enabled: boolean;
  defaultEffort: string;
  lockedEffort: string;
  supportsReasoning: boolean;
  prices: { input: string; output: string; cacheRead: string; cacheWrite5m: string; cacheWrite1h: string };
}

const EFFORT_OPTS = [
  ["", "—"],
  ["off", "关闭"],
  ["low", "低"],
  ["medium", "中"],
  ["high", "高"],
  ["xhigh", "很高"],
  ["max", "最高"],
];

const effortOptText = (v: string, l: string) => (v === "off" ? "不思考" : `推理${l}`);

const TYPE_LABELS: Record<string, string> = { openai: "OpenAI 兼容", openai_responses: "OpenAI Responses", anthropic: "Anthropic", mock: "内置演示" };

function ModelsTab({ tick }: { tick: number }) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [providerModal, setProviderModal] = useState<{ open: boolean; provider?: AdminProvider } | null>(null);
  const [modelModal, setModelModal] = useState<{ open: boolean; model?: AdminModel } | null>(null);
  const [deletingProvider, setDeletingProvider] = useState<AdminProvider | null>(null);
  const [localTick, setLocalTick] = useState(0);
  const [markup, setMarkup] = useState("1");
  const [defaults, setDefaults] = useState<any>({ general: { model: "", effort: "low" } });
  const [registration, setRegistration] = useState<any>({ open: true, requireInvite: false, registerGift: 0 });
  const [searchCfg, setSearchCfg] = useState<any>({
    deepseekApiKeySet: false,
    deepseekApiKeyHint: "",
    deepseekApiBase: "https://api.deepseek.com",
    deepseekNativeTools: true,
  });
  const [dsKey, setDsKey] = useState("");
  const [savingCfg, setSavingCfg] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    api<any>("/api/admin/models")
      .then((d) => {
        setData(d);
        setMarkup(String(d.markup ?? "1"));
        setDefaults(d.defaults || { general: { model: "", effort: "low" } });
        setRegistration({
          open: !!d.registration?.open,
          requireInvite: !!d.registration?.requireInvite,
          registerGift: d.registration?.registerGift || 0,
        });
        setSearchCfg(d.search || {
          deepseekApiKeySet: false,
          deepseekApiKeyHint: "",
          deepseekApiBase: "https://api.deepseek.com",
          deepseekNativeTools: true,
        });
        setDsKey("");
      })
      .catch((e: any) => toast(e?.message || "加载失败", { danger: true }))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    load();
  }, [tick, localTick]);

  const refresh = () => {
    setLocalTick((t) => t + 1);
    useApp.getState().refreshModels().catch(() => {});
  };

  const saveConfig = async (patch: any) => {
    setSavingCfg(true);
    try {
      await api("/api/admin/config", { method: "PUT", body: patch });
      toast("设置已保存");
      refresh();
    } catch (e: any) {
      toast(e?.message || "保存失败", { danger: true });
    } finally {
      setSavingCfg(false);
    }
  };

  const testModel = async (m: AdminModel) => {
    setTestingId(m.id);
    try {
      const res = await api<any>(`/api/admin/models/${m.id}/test`, { method: "POST" });
      toast(res.message || (res.ok ? "调用成功" : "调用失败"), { danger: !res.ok, ms: 5000 });
    } catch (e: any) {
      toast(e?.message || "测试失败", { danger: true });
    } finally {
      setTestingId(null);
    }
  };

  const [reordering, setReordering] = useState(false);
  const moveModel = async (list: AdminModel[], idx: number, dir: number) => {
    const j = idx + dir;
    if (j < 0 || j >= list.length || reordering) return;
    const next = list.slice();
    [next[idx], next[j]] = [next[j], next[idx]];
    setReordering(true);
    try {
      await api("/api/admin/models/reorder", { method: "POST", body: { ids: next.map((m) => m.id) } });
      refresh();
    } catch (e: any) {
      toast(e?.message || "调整顺序失败", { danger: true });
    } finally {
      setReordering(false);
    }
  };

  if (loading && !data) {
    return <div className="flex justify-center py-12 text-ink-3"><Spinner size={22} /></div>;
  }
  if (!data) return null;
  const providers: AdminProvider[] = data.providers || [];
  const models: AdminModel[] = data.models || [];
  const modelIds = models.map((m) => m.id);

  return (
    <div className="flex flex-col gap-6">
      {/* providers */}
      <section>
        <div className="flex items-center gap-2">
          <h2 className="text-[16px] font-semibold text-ink">接口（API）</h2>
          <button type="button" onClick={() => setProviderModal({ open: true })} className="ml-auto min-h-9 rounded-[10px] bg-accent px-3.5 text-[14px] font-medium text-on-accent hover:bg-accent-hover">
            添加接口
          </button>
        </div>
        <p className="mt-1 text-[13px] text-ink-3">配置模型服务商：OpenAI 兼容（/chat/completions）、OpenAI Responses（/v1/responses）、Anthropic（/v1/messages）或内置演示。支持 DeepSeek、Qwen、Moonshot、OpenAI 等。密钥只保存在服务器，不会回显；每个接口可单独配置倍率。</p>
        <ul className="mt-2 flex flex-col gap-1.5">
          {providers.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-2xl bg-panel px-3.5 py-2.5">
              <span className="font-medium text-ink">{p.name}</span>
              <span className="rounded-full bg-sunken px-2 py-0.5 text-[12px] text-ink-2">{TYPE_LABELS[p.type] || p.type}</span>
              {p.markup ? <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[12px] text-accent-text">倍率 ×{p.markup}</span> : null}
              <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-ink-3">{p.baseUrl || "（无需地址）"}</span>
              {p.hasKey && <span className="font-mono text-[12px] text-ink-3">{p.apiKeyHint}</span>}
              <button type="button" className="min-h-8 rounded-lg px-2.5 text-[13px] text-ink-2 hover:bg-selected" onClick={() => setProviderModal({ open: true, provider: p })}>编辑</button>
              <button type="button" className="min-h-8 rounded-lg px-2.5 text-[13px] text-danger hover:bg-selected" onClick={() => setDeletingProvider(p)}>删除</button>
            </li>
          ))}
          {providers.length === 0 && <li className="text-[14px] text-ink-3">还没有接口。</li>}
        </ul>
      </section>

      {/* models */}
      <section>
        <div className="flex items-center gap-2">
          <h2 className="text-[16px] font-semibold text-ink">模型</h2>
          <button type="button" onClick={() => setModelModal({ open: true })} className="ml-auto min-h-9 rounded-[10px] bg-accent px-3.5 text-[14px] font-medium text-on-accent hover:bg-accent-hover">
            添加模型
          </button>
        </div>
        <p className="mt-1 text-[13px] text-ink-3">
          这里配置的模型学生可在输入框里选择，排列顺序即学生看到的模型列表顺序（可用上移 / 下移调整）。价格单位是 元 / 百万 token（成本价）；每次调用按 成本价 × 全局售价倍率 × 接口倍率 从余额扣费。停用的模型学生看不到。
        </p>
        <ul className="mt-2 flex flex-col gap-2">
          {models.map((m, idx) => {
            const isGenDefault = defaults.general?.model === m.id;
            return (
              <li key={m.id} className="rounded-2xl bg-panel px-3.5 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[15.5px] font-semibold text-ink">{m.label}</span>
                  <span className="font-mono text-[12px] text-ink-3">{m.id}</span>
                  {isGenDefault && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[12px] text-accent-text">通用默认</span>}
                  {!m.enabled && <span className="rounded-full bg-sunken px-2 py-0.5 text-[12px] text-ink-3">已停用</span>}
                  {m.supportsReasoning ? <span className="rounded-full bg-sunken px-2 py-0.5 text-[12px] text-ink-2">支持推理</span> : null}
                  {m.lockedEffort ? <span className="rounded-full bg-sunken px-2 py-0.5 text-[12px] text-ink-2">{m.lockedEffort === "off" ? "固定不思考" : `固定推理${({ low: "低", medium: "中", high: "高", xhigh: "很高", max: "最高" } as any)[m.lockedEffort] || m.lockedEffort}`}</span> : null}
                  <span className="ml-auto flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={`上移 ${m.label}`}
                      title="上移"
                      disabled={idx === 0 || reordering}
                      className="flex size-8 items-center justify-center rounded-lg text-ink-2 hover:bg-selected disabled:opacity-30"
                      onClick={() => moveModel(models, idx, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      aria-label={`下移 ${m.label}`}
                      title="下移"
                      disabled={idx === models.length - 1 || reordering}
                      className="flex size-8 items-center justify-center rounded-lg text-ink-2 hover:bg-selected disabled:opacity-30"
                      onClick={() => moveModel(models, idx, 1)}
                    >
                      ↓
                    </button>
                    <button type="button" disabled={testingId === m.id} className="min-h-8 rounded-lg px-2.5 text-[13px] text-ink-2 hover:bg-selected" onClick={() => testModel(m)}>
                      {testingId === m.id ? "正在测试…" : "测试连接"}
                    </button>
                    <button type="button" className="min-h-8 rounded-lg bg-sunken px-2.5 text-[13px] text-ink hover:bg-selected" onClick={() => setModelModal({ open: true, model: m })}>
                      编辑
                    </button>
                  </span>
                </div>
                <div className="mt-1 text-[12.5px] text-ink-3">
                  接口：{m.providerName}{m.upstreamName ? ` · 上游模型名：${m.upstreamName}` : " · 上游模型名同 ID"}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[12.5px] text-ink-3">
                  <span>输入 {m.prices.input}</span>
                  <span>输出 {m.prices.output}</span>
                  <span>缓存读 {m.prices.cacheRead}</span>
                  <span>缓存写 5 分钟 {m.prices.cacheWrite5m}</span>
                  <span>缓存写 1 小时 {m.prices.cacheWrite1h}</span>
                  <span>（元 / 百万 token）</span>
                </div>
              </li>
            );
          })}
          {models.length === 0 && <li className="text-[14px] text-ink-3">还没有模型。请先添加接口，再添加模型。</li>}
        </ul>
      </section>

      {/* global config */}
      <section className="rounded-2xl bg-panel px-3.5 py-4">
        <h2 className="text-[16px] font-semibold text-ink">全局设置</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="xz-label" htmlFor="cfg-markup">售价倍率</label>
            <input id="cfg-markup" className="xz-input" value={markup} onChange={(e) => setMarkup(e.target.value)} inputMode="decimal" placeholder="1" />
            <div className="xz-hint">全局售价倍率：扣费 = 成本价 × 全局售价倍率 × 接口倍率（接口倍率留空按 1）。1 表示不额外加价。</div>
          </div>
          <div>
            <label className="xz-label" htmlFor="cfg-gift">初始余额（元）</label>
            <input id="cfg-gift" className="xz-input" value={microToYuanStr(registration.registerGift)} onChange={(e) => {
              const m = parseYuanToMicro(e.target.value);
              if (m !== null) setRegistration((r: any) => ({ ...r, registerGift: m }));
            }} inputMode="decimal" placeholder="0" />
            <div className="xz-hint">注册后自动添加的余额（不填或 0 表示不加）；邀请码单独设了赠送金额时以邀请码为准。</div>
          </div>
          <div>
            <label className="xz-label" htmlFor="cfg-gm">通用默认模型 / 默认推理</label>
            <div className="flex gap-2">
              <select id="cfg-gm" className="xz-input min-w-0 flex-1" value={defaults.general?.model || ""} onChange={(e) => setDefaults((d: any) => ({ ...d, general: { ...d.general, model: e.target.value } }))}>
                {modelIds.map((id) => <option key={id} value={id}>{models.find((m) => m.id === id)?.label || id}</option>)}
              </select>
              <select className="xz-input w-[7rem] shrink-0" value={defaults.general?.effort || "low"} onChange={(e) => setDefaults((d: any) => ({ ...d, general: { ...d.general, effort: e.target.value } }))}>
                {EFFORT_OPTS.filter(([v]) => v).map(([v, l]) => <option key={v} value={v}>{effortOptText(v, l)}</option>)}
              </select>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Switch checked={registration.open} onChange={(v) => setRegistration((r: any) => ({ ...r, open: v }))} label="开放注册" />
            <span className="text-[14.5px] text-ink">开放自由注册（无邀请码也可注册）</span>
          </div>
          <div className="flex items-center gap-3">
            <Switch checked={registration.requireInvite} onChange={(v) => setRegistration((r: any) => ({ ...r, requireInvite: v }))} label="需要邀请码" />
            <span className="text-[14.5px] text-ink">注册必须填写邀请码</span>
          </div>
        </div>
        <div className="mt-5 border-t pt-4" style={{ borderColor: "var(--line)" }}>
          <h3 className="text-[15px] font-semibold text-ink">联网搜索与会话标题（DeepSeek）</h3>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-3">
            可配置 DeepSeek 的搜索 / 网页抓取 API（<code>/v1/tools/search</code>、<code>/v1/tools/fetch</code>）。
            模型接口为 DeepSeek 官方接口（<code>deepseek-flash</code>）时，会在对话请求里直接声明服务端联网工具（联网搜索 / 阅读链接）并启用会话标题；
            其他模型接口下，web_search / open_url 会优先调用这里配置的 DeepSeek Search/Fetch API，再退回内置搜索。
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="xz-label" htmlFor="cfg-dskey">
                DeepSeek API Key{searchCfg.deepseekApiKeySet ? `（已设置 ${searchCfg.deepseekApiKeyHint || ""}）` : ""}
              </label>
              <input
                id="cfg-dskey"
                className="xz-input font-mono text-[13.5px]"
                type="password"
                autoComplete="off"
                value={dsKey}
                onChange={(e) => setDsKey(e.target.value)}
                placeholder={searchCfg.deepseekApiKeySet ? "留空保持不变" : "sk-…（可留空）"}
              />
              <div className="xz-hint">用于搜索 / 抓取 / 会话标题；留空且模型接口为 DeepSeek 官方接口时，自动复用该接口的 Key。</div>
              {searchCfg.deepseekApiKeySet && (
                <button
                  type="button"
                  className="mt-1.5 min-h-8 rounded-lg px-2 text-[13px] text-danger hover:bg-selected"
                  onClick={() => saveConfig({ deepseekApiKeyClear: true })}
                >
                  清除已保存的 Key
                </button>
              )}
            </div>
            <div>
              <label className="xz-label" htmlFor="cfg-dsbase">DeepSeek 接口地址</label>
              <input
                id="cfg-dsbase"
                className="xz-input font-mono text-[13.5px]"
                value={searchCfg.deepseekApiBase || ""}
                onChange={(e) => setSearchCfg((s: any) => ({ ...s, deepseekApiBase: e.target.value }))}
                placeholder="https://api.deepseek.com"
              />
              <div className="xz-hint">默认 https://api.deepseek.com（不需要带 /v1）。</div>
            </div>
            <div className="flex items-center gap-3 sm:col-span-2">
              <Switch
                checked={!!searchCfg.deepseekNativeTools}
                onChange={(v) => setSearchCfg((s: any) => ({ ...s, deepseekNativeTools: v }))}
                label="DeepSeek 服务端联网工具"
              />
              <span className="text-[14.5px] text-ink">DeepSeek 官方接口（deepseek-flash）直接启用服务端联网搜索 / 阅读链接与会话标题</span>
            </div>
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            disabled={savingCfg}
            className="min-h-11 rounded-[10px] bg-accent px-5 text-[15px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60"
            onClick={() => {
              const m = Number(markup);
              if (!isFinite(m) || m < 0) {
                toast("售价倍率格式不正确", { danger: true });
                return;
              }
              saveConfig({
                markup: m,
                generalDefaultModel: defaults.general?.model,
                generalDefaultEffort: defaults.general?.effort,
                registrationOpen: registration.open,
                requireInvite: registration.requireInvite,
                registerGift: registration.registerGift,
                ...(dsKey.trim() ? { deepseekApiKey: dsKey.trim() } : {}),
                deepseekApiBase: searchCfg.deepseekApiBase,
                deepseekNativeTools: !!searchCfg.deepseekNativeTools,
              });
            }}
          >
            {savingCfg ? "正在保存…" : "保存设置"}
          </button>
        </div>
      </section>

      {providerModal?.open && (
        <ProviderDialog
          provider={providerModal.provider}
          onClose={() => setProviderModal(null)}
          onSaved={() => {
            setProviderModal(null);
            refresh();
          }}
        />
      )}
      {modelModal?.open && (
        <ModelDialog
          model={modelModal.model}
          providers={providers}
          onClose={() => setModelModal(null)}
          onSaved={() => {
            setModelModal(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function ProviderDialog({ provider, onClose, onSaved }: { provider?: AdminProvider; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(provider?.name || "");
  const [type, setType] = useState(provider?.type || "openai");
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl || "");
  const [apiKey, setApiKey] = useState("");
  const [markup, setMarkup] = useState(provider?.markup || "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setError(null);
    if (!name.trim()) {
      setError("接口名称不能为空");
      return;
    }
    if (type !== "mock" && !baseUrl.trim()) {
      setError("请填写 Base URL");
      return;
    }
    setBusy(true);
    try {
      if (provider) {
        await api(`/api/admin/providers/${provider.id}`, { method: "PATCH", body: { name: name.trim(), type, baseUrl: baseUrl.trim(), apiKey: apiKey.trim() || undefined, markup: markup.trim() } });
        toast("接口已保存");
      } else {
        await api("/api/admin/providers", { body: { name: name.trim(), type, baseUrl: baseUrl.trim(), apiKey: apiKey.trim(), markup: markup.trim() } });
        toast("接口已添加");
      }
      onSaved();
    } catch (e: any) {
      setError(e?.message || "保存失败");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} label="模型接口">
      <div className="flex flex-col gap-3 p-1">
        <h2 className="text-[17px] font-semibold text-ink">{provider ? "编辑接口" : "添加接口"}</h2>
        <div>
          <label className="xz-label" htmlFor="pv-name">名称</label>
          <input id="pv-name" className="xz-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="例如 DeepSeek / Anthropic" />
        </div>
        <div>
          <label className="xz-label" htmlFor="pv-type">类型</label>
          <select id="pv-type" className="xz-input" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="openai">OpenAI 兼容（/chat/completions）</option>
            <option value="openai_responses">OpenAI Responses（/v1/responses）</option>
            <option value="anthropic">Anthropic（/v1/messages）</option>
            <option value="mock">内置演示（无需网络）</option>
          </select>
        </div>
        {type !== "mock" && (
          <>
            <div>
              <label className="xz-label" htmlFor="pv-url">Base URL</label>
              <input id="pv-url" className="xz-input font-mono text-[13.5px]" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={type === "anthropic" ? "https://api.anthropic.com" : "https://api.deepseek.com/v1"} />
              <div className="xz-hint">会自动补全 /chat/completions、/v1/responses 或 /v1/messages 路径；也可以直接填完整接口地址。</div>
            </div>
            <div>
              <label className="xz-label" htmlFor="pv-key">API Key</label>
              <input id="pv-key" className="xz-input font-mono text-[13.5px]" type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={provider?.hasKey ? `已保存（${provider.apiKeyHint}），留空不改` : "sk-…"} autoComplete="off" />
            </div>
          </>
        )}
        <div>
          <label className="xz-label" htmlFor="pv-markup">接口倍率（选填）</label>
          <input id="pv-markup" className="xz-input" value={markup} onChange={(e) => setMarkup(e.target.value)} placeholder="留空按 1" inputMode="decimal" />
          <div className="xz-hint">每个接口可单独设倍率；最终扣费 = 成本价 × 全局售价倍率 × 接口倍率。</div>
        </div>
        {error && <div role="alert" className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-[14px] text-danger-text">{error}</div>}
        <div className="flex justify-end gap-2">
          <button type="button" className="min-h-11 rounded-[10px] bg-sunken px-4 text-[15px] text-ink hover:bg-selected" onClick={onClose}>取消</button>
          <button type="button" disabled={busy} className="min-h-11 rounded-[10px] bg-accent px-4 text-[15px] text-on-accent disabled:opacity-60" onClick={submit}>保存</button>
        </div>
      </div>
    </Dialog>
  );
}

function ModelDialog({ model, providers, onClose, onSaved }: { model?: AdminModel; providers: AdminProvider[]; onClose: () => void; onSaved: () => void }) {
  const [id, setId] = useState(model?.id || "");
  const [label, setLabel] = useState(model?.label || "");
  const [providerId, setProviderId] = useState(model?.providerId || providers[0]?.id || "");
  const [upstreamName, setUpstreamName] = useState(model?.upstreamName || "");
  const [enabled, setEnabled] = useState(model ? model.enabled : true);
  const [supportsReasoning, setSupportsReasoning] = useState(model ? model.supportsReasoning : true);
  const [defaultEffort, setDefaultEffort] = useState(model?.defaultEffort || "");
  const [lockedEffort, setLockedEffort] = useState(model?.lockedEffort || "");
  const [prices, setPrices] = useState(model?.prices || { input: "2", output: "8", cacheRead: "0.2", cacheWrite5m: "2", cacheWrite1h: "2" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const setPrice = (k: string, v: string) => setPrices((p: any) => ({ ...p, [k]: v }));

  const submit = async () => {
    setError(null);
    if (!label.trim()) { setError("模型显示名不能为空"); return; }
    if (!model && !/^[A-Za-z0-9_-]{1,40}$/.test(id.trim())) { setError("模型 ID 只能包含字母、数字、下划线和短横线"); return; }
    if (!providerId) { setError("请选择接口"); return; }
    setBusy(true);
    const body: any = {
      label: label.trim(), providerId, upstreamName: upstreamName.trim(), enabled,
      supportsReasoning, defaultEffort, lockedEffort, prices,
    };
    if (!model) body.id = id.trim();
    try {
      if (model) {
        await api(`/api/admin/models/${model.id}`, { method: "PATCH", body });
        toast("模型已保存");
      } else {
        await api("/api/admin/models", { body });
        toast("模型已添加");
      }
      onSaved();
    } catch (e: any) {
      setError(e?.message || "保存失败");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!model) return;
    if (!window.confirm(`删除模型「${model.label}」？`)) return;
    try {
      await api(`/api/admin/models/${model.id}`, { method: "DELETE" });
      toast("模型已删除");
      onSaved();
    } catch (e: any) {
      setError(e?.message || "删除失败");
    }
  };

  const priceFields: [string, string][] = [
    ["input", "输入"],
    ["output", "输出"],
    ["cacheRead", "缓存读"],
    ["cacheWrite5m", "缓存写 5 分钟"],
    ["cacheWrite1h", "缓存写 1 小时"],
  ];

  return (
    <Dialog open onClose={onClose} label={model ? "编辑模型" : "添加模型"}>
      <div className="flex flex-col gap-3 p-1">
        <h2 className="text-[17px] font-semibold text-ink">{model ? "编辑模型" : "添加模型"}</h2>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="xz-label" htmlFor="md-label">显示名</label>
            <input id="md-label" className="xz-input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="例如 群星6.3" />
          </div>
          <div>
            <label className="xz-label" htmlFor="md-id">模型 ID</label>
            <input id="md-id" className="xz-input font-mono text-[13.5px]" value={id} disabled={!!model} onChange={(e) => setId(e.target.value)} placeholder="例如 deepseek-chat" />
          </div>
        </div>
        <div>
          <label className="xz-label" htmlFor="md-provider">接口</label>
          <select id="md-provider" className="xz-input" value={providerId} onChange={(e) => setProviderId(e.target.value)}>
            {providers.map((p) => <option key={p.id} value={p.id}>{p.name}（{TYPE_LABELS[p.type] || p.type}）</option>)}
          </select>
        </div>
        <div>
          <label className="xz-label" htmlFor="md-upstream">上游模型名</label>
          <input id="md-upstream" className="xz-input font-mono text-[13.5px]" value={upstreamName} onChange={(e) => setUpstreamName(e.target.value)} placeholder="请求接口时使用的 model 字段；留空则用模型 ID" />
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <span className="flex items-center gap-2"><Switch checked={enabled} onChange={setEnabled} label="启用" /><span className="text-[14.5px] text-ink">学生可用</span></span>
          <span className="flex items-center gap-2"><Switch checked={supportsReasoning} onChange={setSupportsReasoning} label="支持推理" /><span className="text-[14.5px] text-ink">支持推理强度</span></span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="xz-label" htmlFor="md-de">默认推理</label>
            <select id="md-de" className="xz-input" value={defaultEffort} onChange={(e) => setDefaultEffort(e.target.value)}>
              {EFFORT_OPTS.map(([v, l]) => <option key={v} value={v}>{v ? effortOptText(v, l) : "跟随模式默认"}</option>)}
            </select>
          </div>
          <div>
            <label className="xz-label" htmlFor="md-le">固定推理（可选）</label>
            <select id="md-le" className="xz-input" value={lockedEffort} onChange={(e) => setLockedEffort(e.target.value)}>
              {EFFORT_OPTS.map(([v, l]) => <option key={v} value={v}>{v ? (v === "off" ? "固定为不思考" : `固定为推理${l}`) : "不固定"}</option>)}
            </select>
          </div>
        </div>
        <div>
          <div className="xz-label">价格（成本价，元 / 百万 token）</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {priceFields.map(([k, label2]) => (
              <div key={k}>
                <label className="mb-1 block text-[12.5px] text-ink-3" htmlFor={`md-p-${k}`}>{label2}</label>
                <input id={`md-p-${k}`} className="xz-input min-h-10 py-1.5 text-[14px] tabular-nums" value={(prices as any)[k] ?? "0"} onChange={(e) => setPrice(k, e.target.value)} inputMode="decimal" />
              </div>
            ))}
          </div>
        </div>
        {error && <div role="alert" className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-[14px] text-danger-text">{error}</div>}
        <div className="flex items-center justify-end gap-2">
          {model && (
            <button type="button" className="mr-auto min-h-11 rounded-[10px] px-3 text-[14.5px] text-danger hover:bg-danger-soft" onClick={remove}>
              删除模型
            </button>
          )}
          <button type="button" className="min-h-11 rounded-[10px] bg-sunken px-4 text-[15px] text-ink hover:bg-selected" onClick={onClose}>取消</button>
          <button type="button" disabled={busy} className="min-h-11 rounded-[10px] bg-accent px-4 text-[15px] text-on-accent disabled:opacity-60" onClick={submit}>保存</button>
        </div>
        <p className="text-[12px] leading-relaxed text-ink-3">提示：保存后可回到列表点「测试连接」验证接口是否可用。</p>
      </div>
    </Dialog>
  );
}

// ===========================================================================
// Site & manual
// ===========================================================================

function SiteTab() {
  const site = useApp((s) => s.site);
  const loadSite = useApp((s) => s.loadSite);
  const [brandName, setBrandName] = useState(site?.brandName || "TF AI");
  const [iconUrl, setIconUrl] = useState(site?.brandIconUrl || "");
  const [manual, setManual] = useState<ManualTab[]>(() => JSON.parse(JSON.stringify(site?.manual?.tabs || [])));
  const [selTab, setSelTab] = useState(0);
  const [savingSite, setSavingSite] = useState(false);
  const [savingManual, setSavingManual] = useState(false);
  const [terms, setTerms] = useState(site?.terms || "");
  const [showTermsPreview, setShowTermsPreview] = useState(false);
  const [savingTerms, setSavingTerms] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [iconBroken, setIconBroken] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const cloneManual = (src: ManualTab[] = manual): ManualTab[] =>
    src.map((t) => ({
      title: t.title,
      blocks: (t.blocks || []).map((b) => ({ ...b, items: b.items ? b.items.map((it) => ({ ...it })) : undefined })),
    }));

  const updateTab = (fn: (t: ManualTab) => void) => {
    setManual((prev) => {
      const next = cloneManual(prev);
      const t = next[selTab];
      if (t) fn(t);
      return next;
    });
  };

  const saveSite = async () => {
    if (!brandName.trim()) {
      toast("站点名称不能为空", { danger: true });
      return;
    }
    setSavingSite(true);
    try {
      const res = await api<any>("/api/admin/site", { method: "PUT", body: { brandName: brandName.trim(), brandIconUrl: iconUrl.trim() } });
      useApp.setState({ site: res });
      toast("站点设置已保存");
    } catch (e: any) {
      toast(e?.message || "保存失败", { danger: true });
    } finally {
      setSavingSite(false);
    }
  };

  const uploadIcon = async (file: File) => {
    setUploading(true);
    setIconBroken(false);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await api<{ url: string }>("/api/admin/site/icon", { body: fd });
      setIconUrl(res.url);
      await loadSite();
      toast("图标已上传并生效");
    } catch (e: any) {
      toast(e?.message || "上传失败", { danger: true });
    } finally {
      setUploading(false);
    }
  };

  const addTab = () => {
    const idx = manual.length;
    setManual((prev) => [...prev, { title: "新页面", blocks: [{ type: "para", text: "" }] }]);
    setSelTab(idx);
  };

  const moveTab = (dir: number) => {
    const j = selTab + dir;
    if (j < 0 || j >= manual.length) return;
    setManual((prev) => cloneManual(prev).map((t, i, arr) => (i === selTab ? arr[j] : i === j ? arr[selTab] : t)));
    setSelTab(j);
  };

  const removeTab = () => {
    if (manual.length <= 1) {
      toast("手册至少保留一个标签页", { danger: true });
      return;
    }
    setManual((prev) => prev.filter((_, i) => i !== selTab));
    setSelTab(Math.max(0, selTab - 1));
  };

  const addBlock = (type: ManualBlock["type"]) => {
    updateTab((t) => {
      if (type === "cards") t.blocks.push({ type: "cards", items: [{ title: "", text: "" }] });
      else if (type === "card") t.blocks.push({ type: "card", title: "", text: "" });
      else t.blocks.push({ type: "para", text: "" });
    });
  };

  const moveBlock = (bi: number, dir: number) => {
    updateTab((t) => {
      const j = bi + dir;
      if (j < 0 || j >= t.blocks.length) return;
      const tmp = t.blocks[bi];
      t.blocks[bi] = t.blocks[j];
      t.blocks[j] = tmp;
    });
  };

  const saveManual = async () => {
    setSavingManual(true);
    try {
      const res = await api<any>("/api/admin/site", { method: "PUT", body: { manual: { tabs: manual } } });
      useApp.setState({ site: res });
      setManual(JSON.parse(JSON.stringify(res.manual?.tabs || [])));
      toast("使用手册已保存");
    } catch (e: any) {
      toast(e?.message || "保存失败", { danger: true });
    } finally {
      setSavingManual(false);
    }
  };

  const saveTerms = async () => {
    setSavingTerms(true);
    try {
      const res = await api<any>("/api/admin/site", { method: "PUT", body: { terms } });
      useApp.setState({ site: res });
      toast("用户协议已保存");
    } catch (e: any) {
      toast(e?.message || "保存失败", { danger: true });
    } finally {
      setSavingTerms(false);
    }
  };

  const cur = manual[selTab];
  const blockLabel: Record<string, string> = { para: "段落", card: "卡片", cards: "卡片组" };
  const smallBtn = "min-h-8 rounded-lg px-2.5 text-[13px] text-ink-2 hover:bg-selected disabled:opacity-40";

  return (
    <div className="flex flex-col gap-5">
      {/* site settings */}
      <section className="rounded-2xl bg-panel px-4 py-4">
        <h2 className="text-[16px] font-semibold text-ink">站点设置</h2>
        <p className="mt-1 text-[13px] text-ink-3">修改站点名称与图标；保存后侧栏、登录页、页面标题和使用手册都会立即使用新的名称和图标。</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="xz-label" htmlFor="site-name">站点名称</label>
            <input id="site-name" className="xz-input" maxLength={40} value={brandName} onChange={(e) => setBrandName(e.target.value)} placeholder="例如 TF AI" />
            <div className="xz-hint">显示在侧栏顶部、登录页、浏览器标签页和使用手册标题。</div>
          </div>
          <div>
            <label className="xz-label" htmlFor="site-icon">图标地址（URL）</label>
            <input
              id="site-icon"
              className="xz-input font-mono text-[13.5px]"
              value={iconUrl}
              onChange={(e) => {
                setIconUrl(e.target.value);
                setIconBroken(false);
              }}
              placeholder="https://… 或上传图片；留空使用默认图标"
            />
            <div className="xz-hint">支持 http(s) 图片链接或站内地址；推荐正方形 PNG / SVG，上传不超过 2 MB。</div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl bg-canvas px-3.5 py-3">
          <span className="flex size-12 items-center justify-center overflow-hidden rounded-2xl bg-panel">
            {iconUrl && !iconBroken ? (
              <img src={iconUrl} alt="站点图标预览" className="size-full object-contain" onError={() => setIconBroken(true)} />
            ) : (
              <Logo size={44} />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-semibold text-ink">{brandName || "站点名称"}</span>
            <span className="block text-[12.5px] text-ink-3">{iconUrl ? (iconBroken ? "图片无法加载，请检查地址" : "使用自定义图标") : "使用默认图标（信息图标）"}</span>
          </span>
          <span className="flex shrink-0 flex-wrap items-center gap-1.5">
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,image/x-icon,image/avif"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) uploadIcon(f);
                e.target.value = "";
              }}
            />
            <button type="button" disabled={uploading} className="min-h-9 rounded-[10px] bg-sunken px-3 text-[14px] text-ink hover:bg-selected disabled:opacity-60" onClick={() => fileRef.current?.click()}>
              {uploading ? "正在上传…" : "上传图片"}
            </button>
            <button
              type="button"
              className="min-h-9 rounded-[10px] px-3 text-[14px] text-ink-2 hover:bg-selected"
              onClick={() => {
                setIconUrl("");
                setIconBroken(false);
              }}
            >
              使用默认图标
            </button>
          </span>
        </div>
        <div className="mt-3 flex justify-end">
          <button type="button" disabled={savingSite} className="min-h-11 rounded-[10px] bg-accent px-5 text-[15px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60" onClick={saveSite}>
            {savingSite ? "正在保存…" : "保存站点设置"}
          </button>
        </div>
      </section>

      {/* user agreement */}
      <section className="rounded-2xl bg-panel px-4 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[16px] font-semibold text-ink">用户协议</h2>
          <span className="text-[12.5px] text-ink-3">支持 Markdown；保存后登录 / 注册页与账号菜单会出现《用户协议》入口；留空则不显示。</span>
          <span className="ml-auto flex items-center gap-2">
            <button type="button" className="min-h-9 rounded-[10px] bg-sunken px-3 text-[14px] text-ink hover:bg-selected" onClick={() => setShowTermsPreview((v) => !v)}>
              {showTermsPreview ? "继续编辑" : "预览"}
            </button>
            <button type="button" disabled={savingTerms} className="min-h-11 rounded-[10px] bg-accent px-5 text-[15px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60" onClick={saveTerms}>
              {savingTerms ? "正在保存…" : "保存用户协议"}
            </button>
          </span>
        </div>
        <div className="mt-3">
          {showTermsPreview ? (
            <div className="min-h-24 rounded-2xl bg-canvas px-4 py-3 text-[14.5px] leading-relaxed text-ink">
              {terms.trim() ? <MarkdownHtml text={terms} /> : <span className="text-ink-3">（暂无内容）</span>}
            </div>
          ) : (
            <textarea
              id="terms-text"
              className="xz-input min-h-[10rem] text-[14px]"
              rows={8}
              placeholder={"# 用户协议\n\n写在这里的内容会以 Markdown 渲染给用户查看。"}
              value={terms}
              onChange={(e) => setTerms(e.target.value)}
            />
          )}
        </div>
      </section>

      {/* manual editor */}
      <section className="rounded-2xl bg-panel px-4 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[16px] font-semibold text-ink">使用手册</h2>
          <span className="text-[12.5px] text-ink-3">可编辑每个标签页、段落与卡片；支持 Markdown 和公式。</span>
          <span className="ml-auto flex items-center gap-2">
            <button type="button" className="min-h-9 rounded-[10px] bg-sunken px-3 text-[14px] text-ink hover:bg-selected" onClick={() => setShowPreview((v) => !v)}>
              {showPreview ? "继续编辑" : "预览当前页"}
            </button>
            <button type="button" disabled={savingManual} className="min-h-11 rounded-[10px] bg-accent px-5 text-[15px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60" onClick={saveManual}>
              {savingManual ? "正在保存…" : "保存手册"}
            </button>
          </span>
        </div>

        {/* tabs chips */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {manual.map((t, i) => (
            <button
              key={i}
              type="button"
              className="xz-chip"
              aria-pressed={selTab === i}
              onClick={() => {
                setSelTab(i);
                setShowPreview(false);
              }}
            >
              {t.title || `第 ${i + 1} 页`}
            </button>
          ))}
          <button type="button" className="min-h-7 rounded-full border border-dashed px-2.5 text-[13px] text-ink-3 hover:bg-wash" style={{ borderColor: "var(--line-strong)" }} onClick={addTab}>
            ＋ 新增标签页
          </button>
        </div>

        {cur && (
          <div className="mt-3 rounded-2xl bg-canvas px-3.5 py-3">
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[12rem] flex-1">
                <label className="xz-label" htmlFor="manual-tab-title">标签页标题</label>
                <input
                  id="manual-tab-title"
                  className="xz-input min-h-10 py-1.5 text-[14.5px]"
                  maxLength={30}
                  value={cur.title}
                  onChange={(e) => updateTab((t) => { t.title = e.target.value; })}
                />
              </div>
              <span className="flex items-center gap-1 pb-0.5">
                <button type="button" disabled={selTab <= 0} className={smallBtn} onClick={() => moveTab(-1)}>上移</button>
                <button type="button" disabled={selTab >= manual.length - 1} className={smallBtn} onClick={() => moveTab(1)}>下移</button>
                <button type="button" className={smallBtn + " text-danger"} onClick={removeTab}>删除标签页</button>
              </span>
            </div>

            {showPreview ? (
              <div className="mt-3 rounded-2xl bg-panel px-4 py-4">
                <ManualBlocks blocks={cur.blocks || []} />
              </div>
            ) : (
              <div className="mt-3 flex flex-col gap-2.5">
                {(cur.blocks || []).map((blk, bi) => (
                  <div key={bi} className="rounded-xl bg-panel px-3 py-2.5">
                    <div className="mb-1.5 flex items-center gap-2">
                      <span className="rounded-full bg-sunken px-2 py-0.5 text-[12px] font-medium text-ink-2">{blockLabel[blk.type] || blk.type}</span>
                      <span className="ml-auto flex items-center gap-0.5">
                        <button type="button" disabled={bi <= 0} className={smallBtn} onClick={() => moveBlock(bi, -1)}>上移</button>
                        <button type="button" disabled={bi >= (cur.blocks || []).length - 1} className={smallBtn} onClick={() => moveBlock(bi, 1)}>下移</button>
                        <button type="button" className={smallBtn + " text-danger"} onClick={() => updateTab((t) => { t.blocks.splice(bi, 1); })}>删除</button>
                      </span>
                    </div>
                    {blk.type === "para" && (
                      <textarea
                        className="xz-input text-[14px]"
                        rows={3}
                        placeholder="段落内容；支持 Markdown 和公式；以 ## 开头会显示为标题"
                        value={blk.text || ""}
                        onChange={(e) => updateTab((t) => { t.blocks[bi].text = e.target.value; })}
                      />
                    )}
                    {blk.type === "card" && (
                      <div className="flex flex-col gap-2">
                        <input
                          className="xz-input min-h-10 py-1.5 text-[14.5px]"
                          maxLength={80}
                          placeholder="卡片标题"
                          value={blk.title || ""}
                          onChange={(e) => updateTab((t) => { t.blocks[bi].title = e.target.value; })}
                        />
                        <textarea
                          className="xz-input text-[14px]"
                          rows={3}
                          placeholder="卡片内容"
                          value={blk.text || ""}
                          onChange={(e) => updateTab((t) => { t.blocks[bi].text = e.target.value; })}
                        />
                      </div>
                    )}
                    {blk.type === "cards" && (
                      <div className="flex flex-col gap-2">
                        {(blk.items || []).map((it, ii) => (
                          <div key={ii} className="rounded-lg bg-canvas px-2.5 py-2">
                            <div className="flex items-center gap-2">
                              <input
                                className="xz-input min-h-9 flex-1 py-1 text-[14px]"
                                maxLength={80}
                                placeholder="卡片标题"
                                value={it.title || ""}
                                onChange={(e) => updateTab((t) => { t.blocks[bi].items![ii].title = e.target.value; })}
                              />
                              <button
                                type="button"
                                className={smallBtn + " text-danger"}
                                onClick={() => updateTab((t) => { t.blocks[bi].items!.splice(ii, 1); })}
                              >
                                移除
                              </button>
                            </div>
                            <textarea
                              className="xz-input mt-1.5 text-[14px]"
                              rows={2}
                              placeholder="卡片内容"
                              value={it.text || ""}
                              onChange={(e) => updateTab((t) => { t.blocks[bi].items![ii].text = e.target.value; })}
                            />
                          </div>
                        ))}
                        <button type="button" className="min-h-9 self-start rounded-lg bg-sunken px-3 text-[13px] text-ink hover:bg-selected" onClick={() => updateTab((t) => { t.blocks[bi].items!.push({ title: "", text: "" }); })}>
                          ＋ 添加卡片
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[12.5px] text-ink-3">添加块：</span>
                  <button type="button" className="min-h-9 rounded-lg bg-sunken px-3 text-[13px] text-ink hover:bg-selected" onClick={() => addBlock("para")}>段落</button>
                  <button type="button" className="min-h-9 rounded-lg bg-sunken px-3 text-[13px] text-ink hover:bg-selected" onClick={() => addBlock("card")}>卡片</button>
                  <button type="button" className="min-h-9 rounded-lg bg-sunken px-3 text-[13px] text-ink hover:bg-selected" onClick={() => addBlock("cards")}>卡片组</button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

// ===========================================================================
// Audit
// ===========================================================================

interface AuditUser {
  username: string;
  displayName: string;
  role: string;
  balance: number;
  chatCount: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costMicro: number;
  chargedMicro: number;
}

interface AuditChat {
  id: string;
  title: string;
  mode: string;
  updatedAt: number;
  createdAt: number;
  messageCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costMicro: number;
  chargedMicro: number;
  calls: number;
}

export function AuditTab({ initialUser, tick }: { initialUser?: string; tick: number }) {
  const [users, setUsers] = useState<AuditUser[]>([]);
  const [userQ, setUserQ] = useState("");
  const [selUser, setSelUser] = useState(initialUser || "");
  const [chats, setChats] = useState<AuditChat[]>([]);
  const [chatQ, setChatQ] = useState("");
  const [selChat, setSelChat] = useState<AuditChat | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [auditPages, setAuditPages] = useState<PageStackEntry[]>([]);
  const brandName = useApp((s) => s.site?.brandName || "TF AI");
  const [loading, setLoading] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);

  useEffect(() => {
    api<{ users: AuditUser[] }>("/api/admin/audit/users")
      .then((d) => setUsers(d.users || []))
      .catch((e: any) => toast(e?.message || "加载失败", { danger: true }));
  }, [tick]);

  useEffect(() => {
    if (initialUser) setSelUser(initialUser);
  }, [initialUser]);

  useEffect(() => {
    if (!selUser) {
      setChats([]);
      return;
    }
    setLoading(true);
    const p = new URLSearchParams({ username: selUser });
    if (chatQ.trim()) p.set("q", chatQ.trim());
    api<{ chats: AuditChat[] }>(`/api/admin/audit/chats?${p.toString()}`)
      .then((d) => setChats(d.chats || []))
      .catch((e: any) => toast(e?.message || "加载失败", { danger: true }))
      .finally(() => setLoading(false));
  }, [selUser, chatQ, tick]);

  useEffect(() => {
    if (!selChat) {
      setDetail(null);
      return;
    }
    setLoadingDetail(true);
    api<any>(`/api/admin/audit/chats/${encodeURIComponent(selChat.id)}`)
      .then(setDetail)
      .catch((e: any) => toast(e?.message || "加载失败", { danger: true }))
      .finally(() => setLoadingDetail(false));
  }, [selChat?.id]);

  const filteredUsers = users.filter((u) => !userQ.trim() || u.username.toLowerCase().includes(userQ.trim().toLowerCase()) || (u.displayName || "").toLowerCase().includes(userQ.trim().toLowerCase()));

  if (selChat) {
    return (
      <div>
        <button type="button" onClick={() => setSelChat(null)} className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-[14px] text-ink-2 hover:bg-panel">
          <IconArrowLeft size={16} /> 返回会话列表
        </button>
        {loadingDetail && !detail ? (
          <div className="flex justify-center py-12 text-ink-3"><Spinner size={22} /></div>
        ) : detail ? (
          <div className="mt-2">
            <div className="rounded-2xl bg-panel px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[16.5px] font-semibold text-ink">{detail.chat.title || "新对话"}</h2>
                <span className="rounded-full bg-sunken px-2 py-0.5 text-[12px] text-ink-2">通用</span>
                <span className="text-[13px] text-ink-3">账号：{detail.owner} · 更新于 {fmtDateTime(detail.chat.updatedAt)}</span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-4">
                <div className="rounded-xl bg-canvas px-3 py-2">
                  <div className="text-ink-3">输入 tokens</div>
                  <div className="text-[16px] font-semibold tabular-nums text-ink">{detail.totals.inputTokens.toLocaleString()}</div>
                  <div className="text-[12px] text-ink-3">命中 {detail.totals.cacheReadTokens.toLocaleString()}（{topPercent(detail.totals.cacheReadTokens, detail.totals.inputTokens)}%）</div>
                </div>
                <div className="rounded-xl bg-canvas px-3 py-2">
                  <div className="text-ink-3">未命中 / 缓存写</div>
                  <div className="text-[16px] font-semibold tabular-nums text-ink">{detail.totals.cacheMissTokens.toLocaleString()}</div>
                  <div className="text-[12px] text-ink-3">缓存写 {detail.totals.cacheWriteTokens.toLocaleString()}</div>
                </div>
                <div className="rounded-xl bg-canvas px-3 py-2">
                  <div className="text-ink-3">输出 tokens</div>
                  <div className="text-[16px] font-semibold tabular-nums text-ink">{detail.totals.outputTokens.toLocaleString()}</div>
                  <div className="text-[12px] text-ink-3">调用 {detail.totals.calls} 次</div>
                </div>
                <div className="rounded-xl bg-canvas px-3 py-2">
                  <div className="text-ink-3">成本 / 扣费</div>
                  <div className="text-[16px] font-semibold tabular-nums text-ink">{fmtMoney(detail.totals.chargedMicro)}</div>
                  <div className="text-[12px] text-ink-3">成本 {fmtMoney(detail.totals.costMicro)}</div>
                </div>
              </div>
            </div>

            <div className="mt-3 flex flex-col gap-3">
              {(detail.messages || []).map((m: any) => {
                const usage = detail.usageByMessage?.[m.id];
                const events = (detail.events || []).filter((e: any) => e.messageId === m.id);
                const isUser = m.role === "user";
                const parsedUser = isUser ? parseUserParts(m.parts || []) : null;
                const textParts = (m.parts || []).filter((p: any) => p.type === "text");
                const reasoning = (m.parts || []).filter((p: any) => p.type === "reasoning").map((p: any) => p.text || "").join("");
                const tools = (m.parts || []).filter((p: any) => p.type === "tool");
                const files = (m.parts || []).filter((p: any) => p.type === "file");
                const assistantText = textParts.map((p: any) => p.text).filter((t: string) => t && !/^\[\[(intent|quote|layer|chat|steer)/.test(t.trim())).join("\n\n");
                return (
                  <div key={m.id} className={cls("rounded-2xl px-4 py-3", isUser ? "ml-8 bg-sunken sm:ml-20" : "bg-panel")}>
                    <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink-3">
                      <span className="rounded-full bg-canvas px-2 py-0.5 font-medium text-ink-2">{isUser ? "学生" : brandName}</span>
                      <span>{fmtDateTime(m.createdAt)}</span>
                      {m.metadata?.praised && <span className="rounded-full bg-warn-soft px-2 py-0.5 text-[11.5px] font-medium text-warn-text">问得好</span>}
                      {m.metadata?.feedback === "up" && <span className="rounded-full bg-ok-soft px-2 py-0.5 text-[11.5px] font-medium text-ok-text">回答被赞</span>}
                      {m.metadata?.feedback === "down" && <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[11.5px] font-medium text-danger-text">回答被踩</span>}
                      {usage && (
                        <span className="ml-auto flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span>输入 {usage.inputTokens.toLocaleString()}</span>
                          <span className="text-ok">命中 {usage.cacheReadTokens.toLocaleString()}</span>
                          <span>未命中 {usage.cacheMissTokens.toLocaleString()}</span>
                          <span>缓存写 {usage.cacheWriteTokens.toLocaleString()}</span>
                          <span>输出 {usage.outputTokens.toLocaleString()}</span>
                          <span className="text-ink-2">成本 {fmtMoney(usage.costMicro)} · 扣除 {fmtMoney(usage.chargedMicro)}</span>
                        </span>
                      )}
                    </div>
                    {isUser && parsedUser ? (
                      <div className="mt-2 whitespace-pre-wrap text-[15px] leading-relaxed text-ink">
                        {parsedUser.intent && <span className="mr-2 rounded-full bg-accent-soft px-2 py-0.5 text-[12px] text-accent-text">{parsedUser.intent}</span>}
                        {parsedUser.steer && <span className="mr-2 rounded-full bg-accent-soft px-2 py-0.5 text-[12px] text-accent-text">补充</span>}
                        {parsedUser.text || <span className="text-ink-3">（无文本）</span>}
                      </div>
                    ) : (
                      <div className="mt-2 min-w-0">
                        {reasoning && (
                          <details className="mb-2">
                            <summary className="cursor-pointer text-[13px] text-ink-3 hover:text-ink-2">思考过程（{reasoning.length} 字）</summary>
                            <div className="mt-1 rounded-xl bg-canvas px-3 py-2 text-[13.5px] text-ink-3"><MarkdownHtml text={reasoning} /></div>
                          </details>
                        )}
                        {assistantText && (() => {
                          const parsedAudit = parseBlocks(assistantText);
                          const openAuditPage = (node: PageNode, siblings: PageNode[], mid: string) => {
                            setAuditPages([{ node, siblings, index: Math.max(0, siblings.indexOf(node)), messageId: mid }]);
                          };
                          return (
                            <div className="text-[15px]">
                              <AssistantBlocks
                                nodes={parsedAudit.nodes}
                                onOpenPage={(node) => openAuditPage(node as PageNode, parsedAudit.nodes.filter((n) => n.type === "page") as PageNode[], m.id)}
                                onAnchor={(anchor, label) => {
                                  const found = parsedAudit.pages.find((pg) => pg.anchor === anchor);
                                  if (found) {
                                    const sibs = parsedAudit.nodes.filter((n) => n.type === "page") as PageNode[];
                                    openAuditPage(found.node as PageNode, sibs, m.id);
                                  } else {
                                    toast(`链接「${label || anchor}」指向的内容未在回复中写出`);
                                  }
                                }}
                              />
                            </div>
                          );
                        })()}
                        {tools.length > 0 && (
                          <details className="mt-2">
                            <summary className="cursor-pointer text-[13px] text-ink-3 hover:text-ink-2">
                              处理过程 · {tools.length} 步
                            </summary>
                            <ul className="mt-1 flex flex-col gap-1">
                              {tools.map((t: any) => (
                                <li key={t.toolCallId} className="rounded-xl bg-canvas px-3 py-2 text-[13px]">
                                  <div className="flex items-center gap-2 text-ink-2">
                                    <span className="font-medium">{t.label || t.toolName}</span>
                                    <span className="font-mono text-[11.5px] text-ink-3">{t.toolName}</span>
                                    <span className={cls("ml-auto", t.state === "output-error" ? "text-danger" : "text-ok")}>{t.state === "output-error" ? "失败" : "已完成"}</span>
                                  </div>
                                  <pre className="mt-1 max-h-48 overflow-auto scroll-thin whitespace-pre-wrap break-words font-mono text-[11.5px] leading-relaxed text-ink-3">
                                    {typeof t.output === "string" ? t.output.slice(0, 4000) : JSON.stringify(t.output ?? t.input ?? {}, null, 2).slice(0, 4000)}
                                  </pre>
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                        {files.length > 0 && <div className="mt-1 text-[12.5px] text-ink-3">附件：{files.map((f: any) => f.filename).join("、")}</div>}
                        {usage && events.length > 0 && (
                          <details className="mt-2">
                            <summary className="cursor-pointer text-[13px] text-ink-3 hover:text-ink-2">用量明细（{events.length} 次调用）</summary>
                            <div className="mt-1 overflow-x-auto">
                              <table className="xz-table text-[12.5px]">
                                <thead>
                                  <tr><th>#</th><th>模型</th><th>输入</th><th>命中</th><th>未命中</th><th>缓存写</th><th>输出</th><th>成本</th><th>扣除</th></tr>
                                </thead>
                                <tbody>
                                  {events.map((e: any, i: number) => (
                                    <tr key={i}>
                                      <td>{i + 1}</td>
                                      <td className="font-mono">{e.modelId}</td>
                                      <td className="tabular-nums">{e.inputTokens.toLocaleString()}</td>
                                      <td className="tabular-nums text-ok">{e.cacheReadTokens.toLocaleString()}</td>
                                      <td className="tabular-nums">{e.cacheMissTokens.toLocaleString()}</td>
                                      <td className="tabular-nums">{e.cacheWriteTokens.toLocaleString()}</td>
                                      <td className="tabular-nums">{e.outputTokens.toLocaleString()}</td>
                                      <td className="tabular-nums">{fmtMoney(e.costMicro)}</td>
                                      <td className="tabular-nums">{fmtMoney(e.chargedMicro)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </details>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              {(!detail.messages || detail.messages.length === 0) && <p className="py-6 text-center text-[14px] text-ink-3">这个对话还没有消息。</p>}
            </div>
            <PageDialog
              stack={auditPages}
              onPop={() => setAuditPages((s) => s.slice(0, -1))}
              onClose={() => setAuditPages([])}
              onSwitchSibling={(index) =>
                setAuditPages((s) => {
                  if (!s.length) return s;
                  const top = s[s.length - 1];
                  const nd = top.siblings[index];
                  if (!nd) return s;
                  return [...s.slice(0, -1), { ...top, node: nd, index }];
                })
              }
              onPushNested={(child, siblings) =>
                setAuditPages((s) => {
                  const top = s[s.length - 1];
                  if (!top) return s;
                  return [...s, { node: child, siblings, index: Math.max(0, siblings.indexOf(child)), messageId: top.messageId }];
                })
              }
              onAnchor={(anchor, label) => {
                const top = auditPages[auditPages.length - 1];
                if (!top) return;
                const searchNodes = (nodes: any[]): any | null => {
                  const sibs = nodes.filter((n) => n.type === "page");
                  for (const pg of sibs) {
                    if (pg.anchor === anchor) return { node: pg, siblings: sibs };
                    const inner = searchNodes(pg.children || []);
                    if (inner) return inner;
                  }
                  for (const n of nodes) {
                    if (n.type === "details") {
                      const inner = searchNodes(n.children || []);
                      if (inner) return inner;
                    }
                  }
                  return null;
                };
                const hit = searchNodes(top.node.children);
                if (hit) setAuditPages((s) => [...s, { node: hit.node, siblings: hit.siblings, index: Math.max(0, hit.siblings.indexOf(hit.node)), messageId: top.messageId }]);
                else toast(`链接「${label || anchor}」指向的内容未写出`);
              }}
            />
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
      <div>
        <div className="flex items-center gap-2">
          <h2 className="text-[15px] font-semibold text-ink">账号</h2>
          <span className="text-[12.5px] text-ink-3">{filteredUsers.length} 个</span>
        </div>
        <input className="xz-input mt-2 min-h-10 py-1.5 text-[14px]" placeholder="搜用户名或名称" value={userQ} onChange={(e) => setUserQ(e.target.value)} />
        <ul className="mt-2 flex max-h-[60vh] flex-col gap-0.5 overflow-y-auto scroll-thin">
          {filteredUsers.map((u) => (
            <li key={u.username}>
              <button
                type="button"
                onClick={() => {
                  setSelUser(u.username);
                  setSelChat(null);
                }}
                className={cls(
                  "flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left",
                  selUser === u.username ? "bg-selected" : "hover:bg-panel"
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate text-[14.5px] font-medium text-ink">{u.displayName || u.username}</span>
                  <span className="block truncate text-[12px] text-ink-3">{u.username} · {u.chatCount} 个对话</span>
                </span>
                <span className={cls("shrink-0 text-[12px] tabular-nums", u.balance <= 0 ? "text-danger" : "text-ink-3")}>{fmtMoney(u.balance)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div>
        {!selUser ? (
          <div className="flex flex-col items-center gap-1 rounded-2xl bg-panel px-4 py-14 text-center">
            <p className="text-[15px] text-ink-2">选择左侧账号，查看他的全部会话与用量</p>
            <p className="text-[13px] text-ink-3">审计视图为只读：可查看每条消息的输入 / 输出 tokens、缓存命中与未命中、成本与扣费。</p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[15px] font-semibold text-ink">「{selUser}」的全部会话</h2>
              <input className="xz-input ml-auto min-h-10 max-w-[16rem] flex-1 py-1.5 text-[14px]" placeholder="搜会话标题或内容" value={chatQ} onChange={(e) => setChatQ(e.target.value)} />
            </div>
            {loading && !chats.length ? (
              <div className="flex justify-center py-12 text-ink-3"><Spinner size={22} /></div>
            ) : chats.length === 0 ? (
              <p className="mt-4 rounded-2xl bg-panel px-4 py-8 text-center text-[14px] text-ink-3">这个账号还没有对话。</p>
            ) : (
              <div className="mt-2 overflow-x-auto scroll-thin rounded-2xl bg-panel">
                <table className="xz-table min-w-[52rem]">
                  <thead>
                    <tr><th>会话</th><th>消息</th><th>用量（输入 / 命中 / 输出）</th><th>成本 / 扣费</th><th>更新时间</th><th /></tr>
                  </thead>
                  <tbody>
                    {chats.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <div className="font-medium text-ink">{c.title || "新对话"}</div>
                          <div className="text-[12px] text-ink-3">通用 · {c.id}</div>
                        </td>
                        <td className="tabular-nums">{c.messageCount}</td>
                        <td className="text-[12.5px] tabular-nums">
                          {c.inputTokens.toLocaleString()} / {c.cacheReadTokens.toLocaleString()}（{topPercent(c.cacheReadTokens, c.inputTokens)}%）/ {c.outputTokens.toLocaleString()}
                          <div className="text-ink-3">调用 {c.calls} 次</div>
                        </td>
                        <td className="text-[13px] tabular-nums">{fmtMoney(c.chargedMicro)}<div className="text-[12px] text-ink-3">成本 {fmtMoney(c.costMicro)}</div></td>
                        <td className="text-[13px] text-ink-3">{fmtDateTime(c.updatedAt)}</td>
                        <td>
                          <button type="button" className="min-h-8 rounded-lg bg-sunken px-3 text-[13px] text-ink hover:bg-selected" onClick={() => setSelChat(c)}>
                            查看会话
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ===========================================================================
// Risk reports & answer feedback
// ===========================================================================

const RISK_LABELS: Record<string, string> = { harmful: "有害内容", jailbreak: "越狱绕过", distress: "危机求助" };

function FeedbackTab({ tick, onAudit }: { tick: number; onAudit: (username: string) => void }) {
  const [reports, setReports] = useState<any[]>([]);
  const [fb, setFb] = useState<{ items: any[]; up: number; down: number } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      api<{ reports: any[] }>("/api/admin/risk-reports").then((d) => d.reports || []).catch(() => []),
      api<{ items: any[]; up: number; down: number }>("/api/admin/feedback").catch(() => null),
    ])
      .then(([r, f]) => {
        setReports(r);
        setFb(f);
      })
      .finally(() => setLoading(false));
  }, [tick]);

  if (loading && !fb) return <div className="flex justify-center py-12 text-ink-3"><Spinner size={22} /></div>;

  return (
    <div className="flex flex-col gap-6">
      <section>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[16px] font-semibold text-ink">风险上报</h2>
          <span className="text-[12.5px] text-ink-3">{reports.length} 条</span>
        </div>
        <p className="mt-1 text-[13px] text-ink-3">模型通过 report_risk 工具上报的安全风险（有害内容 / 越狱绕过 / 危机求助），按时间倒序。</p>
        {reports.length === 0 ? (
          <p className="mt-3 rounded-2xl bg-panel px-4 py-6 text-center text-[14px] text-ink-3">暂无风险上报。</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {reports.map((r) => (
              <li key={r.id} className="rounded-2xl bg-panel px-3.5 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cls("rounded-full px-2 py-0.5 text-[12px] font-medium", r.category === "distress" ? "bg-warn-soft text-warn-text" : "bg-danger-soft text-danger-text")}>
                    {RISK_LABELS[r.category] || r.category}
                  </span>
                  <span className="text-[14px] font-medium text-ink">{r.displayName}（{r.username}）</span>
                  <span className="text-[12.5px] text-ink-3">{fmtDateTime(r.createdAt)}</span>
                  {r.chatTitle && <span className="min-w-0 truncate text-[12.5px] text-ink-3">· {r.chatTitle}</span>}
                  <button type="button" className="ml-auto min-h-8 rounded-lg px-2.5 text-[13px] text-ink-2 hover:bg-selected" onClick={() => onAudit(r.username)}>
                    审计该账号
                  </button>
                </div>
                <div className="mt-1.5 whitespace-pre-wrap break-words rounded-xl bg-canvas px-3 py-2 text-[13.5px] leading-relaxed text-ink-2">
                  {r.evidence || "（无摘要）"}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[16px] font-semibold text-ink">回答评价（赞 / 踩）</h2>
          {fb && <span className="text-[12.5px] text-ink-3">赞 {fb.up} · 踩 {fb.down}</span>}
        </div>
        <p className="mt-1 text-[13px] text-ink-3">同学对 AI 回答点的赞和踩，按最近更新时间排序。</p>
        {!fb || fb.items.length === 0 ? (
          <p className="mt-3 rounded-2xl bg-panel px-4 py-6 text-center text-[14px] text-ink-3">还没有同学对回答点赞或点踩。</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {fb.items.map((it) => (
              <li key={it.messageId} className="rounded-2xl bg-panel px-3.5 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cls("rounded-full px-2 py-0.5 text-[12px] font-medium", it.rating === "up" ? "bg-ok-soft text-ok-text" : "bg-danger-soft text-danger-text")}>
                    {it.rating === "up" ? "赞" : "踩"}
                  </span>
                  <span className="text-[14px] font-medium text-ink">{it.displayName}（{it.username}）</span>
                  <span className="text-[12.5px] text-ink-3">{fmtDateTime(it.updatedAt)}</span>
                  {it.chatTitle && <span className="min-w-0 truncate text-[12.5px] text-ink-3">· {it.chatTitle}</span>}
                  <button type="button" className="ml-auto min-h-8 rounded-lg px-2.5 text-[13px] text-ink-2 hover:bg-selected" onClick={() => onAudit(it.username)}>
                    审计该账号
                  </button>
                </div>
                <div className="mt-1.5 break-words rounded-xl bg-canvas px-3 py-2 text-[13.5px] leading-relaxed text-ink-2">
                  {it.preview || "（无文本内容）"}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// ===========================================================================
// Notices
// ===========================================================================

function NoticesTab({ tick }: { tick: number }) {
  const [notices, setNotices] = useState<any[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [retracting, setRetracting] = useState<any | null>(null);
  const [localTick, setLocalTick] = useState(0);

  const load = () => {
    api<any[]>("/api/admin/notices").then(setNotices).catch(() => {});
    api<any>("/api/admin/users").then((d) => setUsers(d.users || [])).catch(() => {});
  };
  useEffect(() => {
    load();
  }, [tick, localTick]);

  const send = async () => {
    if (!title.trim()) { toast("公告标题不能为空", { danger: true }); return; }
    if (!body.trim()) { toast("公告内容不能为空", { danger: true }); return; }
    if (target && !users.some((u) => u.username === target)) {
      toast("没有匹配的账号，发不出去", { danger: true });
      return;
    }
    setBusy(true);
    try {
      await api("/api/admin/notices", { body: { title: title.trim(), body: body.trim(), username: target || undefined } });
      const who = target ? users.find((u) => u.username === target) : null;
      toast(who ? `已发给 ${who.displayName || who.username}` : "已发给所有人");
      setTitle("");
      setBody("");
      setTarget("");
      setLocalTick((t) => t + 1);
      useApp.getState().loadNotices().catch(() => {});
    } catch (e: any) {
      toast(e?.message || "发送失败", { danger: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="rounded-2xl bg-panel px-4 py-4">
        <h2 className="text-[16px] font-semibold text-ink">发布公告</h2>
        <p className="mt-1 text-[13px] text-ink-3">发布后会出现在所有人页面顶部的公告栏和侧栏「通知」里；选了账号就只发给这个人。内容支持 Markdown。</p>
        <div className="mt-3 flex flex-col gap-3">
          <div>
            <label className="xz-label" htmlFor="nt-title">标题</label>
            <input id="nt-title" className="xz-input" maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div>
            <label className="xz-label" htmlFor="nt-body">内容</label>
            <textarea id="nt-body" className="xz-input" rows={3} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} />
          </div>
          <div>
            <label className="xz-label" htmlFor="nt-target">只发给（可空）</label>
            <select id="nt-target" className="xz-input" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">所有人（全体）</option>
              {users.map((u) => (
                <option key={u.username} value={u.username}>
                  {u.displayName || u.username}（{u.username}）
                </option>
              ))}
            </select>
            <div className="xz-hint">空着就发给所有人</div>
          </div>
          <div className="flex justify-end">
            <button type="button" disabled={busy} className="min-h-11 rounded-[10px] bg-accent px-5 text-[15px] text-on-accent disabled:opacity-60" onClick={send}>发布</button>
          </div>
        </div>
      </section>
      <section>
        <h2 className="text-[15px] font-semibold text-ink">发过的公告</h2>
        {notices.length === 0 ? (
          <p className="mt-3 text-[14px] text-ink-3">还没有发过。</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {notices.map((n) => (
              <li key={n.id} className={cls("rounded-2xl bg-panel px-3.5 py-3", n.retractedAt && "opacity-60")}>
                <div className="flex items-center gap-2">
                  <span className="text-[14.5px] font-medium text-ink">{n.title}</span>
                  {n.retractedAt && <span className="rounded-full bg-sunken px-2 py-0.5 text-[12px] text-ink-3">已撤回</span>}
                  <button
                    type="button"
                    disabled={!!n.retractedAt}
                    className="ml-auto min-h-8 rounded-lg px-2.5 text-[13px] text-danger hover:bg-selected disabled:opacity-40"
                    onClick={() => setRetracting(n)}
                  >
                    撤回
                  </button>
                </div>
                <div className="mt-0.5 text-[12.5px] text-ink-3">
                  {n.username ? `只发给 ${n.username}` : "全体"} · {fmtDateTime(n.at)}
                  {n.retractedAt ? ` · 已于 ${fmtDateTime(n.retractedAt)} 撤回` : ""}
                </div>
                <div className="mt-1 line-clamp-2 text-[13.5px] text-ink-2">{n.body}</div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <ConfirmDialog
        open={!!retracting}
        title={retracting ? `撤回「${retracting.title}」？` : ""}
        message="撤回后不能恢复，所有人的通知里都不再显示这一条。"
        confirmText="撤回"
        danger
        onCancel={() => setRetracting(null)}
        onConfirm={async () => {
          if (!retracting) return;
          try {
            await api(`/api/admin/notices/${retracting.id}/retract`, { method: "POST" });
            toast(`已撤回「${retracting.title}」`);
          } catch (e: any) {
            toast(e?.message || "撤回失败", { danger: true });
          }
          setRetracting(null);
          setLocalTick((t) => t + 1);
        }}
      />
    </div>
  );
}

// ===========================================================================
// Invites
// ===========================================================================

function InvitesTab({ tick }: { tick: number }) {
  const [invites, setInvites] = useState<any[]>([]);
  const [customCode, setCustomCode] = useState("");
  const [maxUses, setMaxUses] = useState("1");
  const [gift, setGift] = useState("");
  const [note, setNote] = useState("");
  const [expires, setExpires] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<any | null>(null);
  const [revoking, setRevoking] = useState<any | null>(null);
  const [localTick, setLocalTick] = useState(0);
  const user = useApp((s) => s.user);

  const load = () => {
    api<any[]>("/api/admin/invites").then(setInvites).catch(() => {});
  };
  useEffect(() => {
    load();
  }, [tick, localTick]);

  const create = async () => {
    setError(null);
    const n = Number(maxUses);
    if (!Number.isInteger(n) || n < 1) {
      setError("人数上限要是正整数");
      return;
    }
    const cc = customCode.trim();
    if (cc && !/^[A-Za-z0-9_-]{3,32}$/.test(cc)) {
      setError("自定义邀请码需为 3–32 位字母、数字、下划线或短横线");
      return;
    }
    let giftMicro = 0;
    if (gift.trim()) {
      const m = parseYuanToMicro(gift);
      if (m === null || m < 0) {
        setError("赠送金额不对");
        return;
      }
      giftMicro = m;
    }
    let expiresAt: number | null = null;
    if (expires) {
      const d = new Date(expires + "T23:59:59+08:00");
      if (!isNaN(d.getTime())) expiresAt = d.getTime();
    }
    setBusy(true);
    try {
      const inv = await api<any>("/api/admin/invites", { body: { code: cc || undefined, maxUses: n, gift: giftMicro, note: note.trim(), expiresAt } });
      setCreated(inv);
      setCustomCode("");
      setGift("");
      setNote("");
      setExpires("");
      setLocalTick((t) => t + 1);
    } catch (e: any) {
      setError(e?.message || "生成失败");
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string, okMsg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMsg);
    } catch {
      toast("复制失败，请手动选中复制", { danger: true });
    }
  };

  const active = invites.filter((i) => !i.revoked && i.uses < i.maxUses && (!i.expiresAt || i.expiresAt > Date.now()));
  const inactive = invites.filter((i) => !active.includes(i));

  const statusOf = (i: any) => (i.revoked ? "已作废" : i.uses >= i.maxUses ? "已用完" : i.expiresAt && i.expiresAt < Date.now() ? "已过期" : "可用");
  const linkOf = (code: string) => `${window.location.origin}/?invite=${code}`;

  const renderItem = (i: any) => (
    <li key={i.code} className="rounded-2xl bg-panel px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[15px] font-semibold text-ink">{i.code}</span>
        <span className={cls("rounded-full px-2 py-0.5 text-[12px]", statusOf(i) === "可用" ? "bg-ok-soft text-ok-text" : "bg-sunken text-ink-3")}>{statusOf(i)}</span>
        <span className="ml-auto flex gap-1">
          <button type="button" className="min-h-8 rounded-lg px-2.5 text-[13px] text-ink-2 hover:bg-selected" onClick={() => copy(linkOf(i.code), "注册链接已复制")}>
            复制链接
          </button>
          {!i.revoked && (
            <button type="button" className="min-h-8 rounded-lg px-2.5 text-[13px] text-danger hover:bg-selected" onClick={() => setRevoking(i)}>
              作废
            </button>
          )}
        </span>
      </div>
      <div className="mt-1 text-[12.5px] text-ink-3">
        已用 {i.uses} / {i.maxUses}
        {i.gift ? ` · 注册赠送 ${fmtMoney(i.gift)}` : ""}
        {i.expiresAt ? ` · 有效期至 ${fmtDate(i.expiresAt)}` : ""}
        {i.note ? ` · ${i.note}` : ""}
        {i.usedBy?.length ? ` · 注册的：${i.usedBy.join("、")}` : ""}
      </div>
    </li>
  );

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="rounded-2xl bg-panel px-4 py-4">
        <h2 className="text-[16px] font-semibold text-ink">生成邀请码</h2>
        <p className="mt-1 text-[13px] text-ink-3">同学用邀请码在登录页注册；注册后可获得下面设置的赠送余额（未填则用全局初始余额），之后按实际用量从余额扣费。</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <div className="col-span-2">
            <label className="xz-label" htmlFor="iv-code">邀请码（选填，留空随机生成）</label>
            <input id="iv-code" className="xz-input font-mono" maxLength={32} value={customCode} onChange={(e) => setCustomCode(e.target.value)} placeholder="例如 CLASS2026（3–32 位字母、数字、下划线或短横线）" />
          </div>
          <div>
            <label className="xz-label" htmlFor="iv-max">人数上限</label>
            <input id="iv-max" className="xz-input" inputMode="numeric" value={maxUses} onChange={(e) => setMaxUses(e.target.value)} />
          </div>
          <div>
            <label className="xz-label" htmlFor="iv-gift">注册赠送（元，选填）</label>
            <input id="iv-gift" className="xz-input" inputMode="decimal" value={gift} onChange={(e) => setGift(e.target.value)} placeholder="例如 5" />
          </div>
          <div>
            <label className="xz-label" htmlFor="iv-exp">有效期至（选填）</label>
            <input id="iv-exp" className="xz-input" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </div>
        </div>
        <div className="mt-2">
          <label className="xz-label" htmlFor="iv-note">备注（选填）</label>
          <input id="iv-note" className="xz-input" maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} placeholder="只有管理员看得到，比如发给了谁" />
        </div>
        {error && <div role="alert" className="mt-2 rounded-xl bg-danger-soft px-3.5 py-2.5 text-[14px] text-danger-text">{error}</div>}
        <div className="mt-3 flex justify-end">
          <button type="button" disabled={busy} className="min-h-11 rounded-[10px] bg-accent px-5 text-[15px] text-on-accent disabled:opacity-60" onClick={create}>生成</button>
        </div>
      </section>
      <section>
        <h2 className="text-[15px] font-semibold text-ink">邀请码</h2>
        {active.length === 0 && <p className="mt-2 text-[14px] text-ink-3">没有还能用的邀请码。</p>}
        <ul className="mt-2 flex flex-col gap-2">{active.map(renderItem)}</ul>
        {inactive.length > 0 && (
          <details className="mt-3">
            <summary className="cursor-pointer text-[13.5px] text-ink-3 hover:text-ink-2">还有 {inactive.length} 个已用完、过期或作废的</summary>
            <ul className="mt-2 flex flex-col gap-2">{inactive.map(renderItem)}</ul>
          </details>
        )}
      </section>

      {created && (
        <Dialog open onClose={() => setCreated(null)} label="邀请码已生成">
          <div className="flex flex-col gap-3 p-1">
            <h2 className="text-[17px] font-semibold text-ink">邀请码已生成</h2>
            <div className="rounded-2xl bg-panel px-4 py-3 text-center">
              <div className="font-mono text-[24px] font-bold tracking-wider text-ink">{created.code}</div>
            </div>
            <div>
              <div className="xz-label">注册链接</div>
              <div className="break-all rounded-xl bg-panel px-3 py-2 font-mono text-[12.5px] text-ink-2">{linkOf(created.code)}</div>
              <div className="xz-hint">把链接发给同学，点开就是填好邀请码的注册页。</div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="min-h-11 rounded-[10px] bg-sunken px-4 text-[15px] text-ink hover:bg-selected" onClick={() => copy(created.code, "已复制邀请码")}>复制邀请码</button>
              <button type="button" className="min-h-11 rounded-[10px] bg-accent px-4 text-[15px] text-on-accent" onClick={() => copy(linkOf(created.code), "注册链接已复制")}>复制链接</button>
            </div>
          </div>
        </Dialog>
      )}
      <ConfirmDialog
        open={!!revoking}
        title={revoking ? `作废邀请码 ${revoking.code}？` : ""}
        message="作废后不能再用它注册；已经注册的账号不受影响。"
        confirmText="作废"
        danger
        onCancel={() => setRevoking(null)}
        onConfirm={async () => {
          if (!revoking) return;
          try {
            await api(`/api/admin/invites/${revoking.code}`, { method: "DELETE" });
            toast("邀请码已作废");
          } catch (e: any) {
            toast(e?.message || "作废失败", { danger: true });
          }
          setRevoking(null);
          setLocalTick((t) => t + 1);
        }}
      />
    </div>
  );
}

// ===========================================================================
// Redeem codes（兑换码：注册后兑换余额）
// ===========================================================================

function RechargeCard() {
  const [cfg, setCfg] = useState<{ enabled: boolean; note: string } | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);

  useEffect(() => {
    api<{ enabled: boolean; note: string }>("/api/admin/recharge")
      .then((d) => {
        setCfg(d);
        setEnabled(!!d.enabled);
        setNote(d.note || "");
      })
      .catch((e: any) => toast(e?.message || "加载失败", { danger: true }));
  }, []);

  const save = async () => {
    setBusy(true);
    try {
      const d = await api<{ enabled: boolean; note: string }>("/api/admin/recharge", { method: "PUT", body: { enabled, note } });
      setCfg(d);
      setEnabled(!!d.enabled);
      setNote(d.note || "");
      await useApp.getState().loadSite();
      toast("充值设置已保存");
    } catch (e: any) {
      toast(e?.message || "保存失败", { danger: true });
    } finally {
      setBusy(false);
    }
  };

  if (!cfg) return null;

  return (
    <section className="rounded-2xl bg-panel px-4 py-4 lg:col-span-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[16px] font-semibold text-ink">充值页面</h2>
        <span className="text-[12.5px] text-ink-3">开放后，账号菜单与「余额与明细」中出现「充值」入口：展示下方说明并支持输入兑换码；关闭（默认）时学生无法兑换。</span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2.5">
        <Switch checked={enabled} onChange={setEnabled} label="开放充值页面" />
        <span className="text-[14px] text-ink-2">{enabled ? "充值页面已开放" : "充值页面已关闭（默认）"}</span>
        <span className="ml-auto flex items-center gap-2">
          <button type="button" className="min-h-9 rounded-[10px] bg-sunken px-3 text-[14px] text-ink hover:bg-selected" onClick={() => setPreview((v) => !v)}>
            {preview ? "继续编辑" : "预览说明"}
          </button>
          <button type="button" disabled={busy} className="min-h-11 rounded-[10px] bg-accent px-5 text-[15px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60" onClick={save}>
            {busy ? "正在保存…" : "保存充值设置"}
          </button>
        </span>
      </div>
      <div className="mt-3">
        <label className="xz-label" htmlFor="rc-note">充值说明（支持 Markdown）</label>
        {preview ? (
          <div className="min-h-20 rounded-2xl bg-canvas px-4 py-3 text-[14.5px] leading-relaxed text-ink">
            {note.trim() ? <MarkdownHtml text={note} /> : <span className="text-ink-3">（暂无内容）</span>}
          </div>
        ) : (
          <textarea
            id="rc-note"
            className="xz-input min-h-[7rem] text-[14px]"
            rows={6}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="展示在充值弹窗里的说明，支持 Markdown 渲染"
          />
        )}
      </div>
    </section>
  );
}

function RedeemTab({ tick }: { tick: number }) {
  const [codes, setCodes] = useState<any[]>([]);
  const [customCode, setCustomCode] = useState("");
  const [amountYuan, setAmountYuan] = useState("");
  const [maxUses, setMaxUses] = useState("1");
  const [note, setNote] = useState("");
  const [expires, setExpires] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<any | null>(null);
  const [revoking, setRevoking] = useState<any | null>(null);
  const [localTick, setLocalTick] = useState(0);

  const load = () => {
    api<any[]>("/api/admin/redeem-codes").then(setCodes).catch(() => {});
  };
  useEffect(() => {
    load();
  }, [tick, localTick]);

  const create = async () => {
    setError(null);
    const cc = customCode.trim();
    if (cc && !/^[A-Za-z0-9_-]{3,32}$/.test(cc)) {
      setError("自定义兑换码需为 3–32 位字母、数字、下划线或短横线");
      return;
    }
    const amount = parseYuanToMicro(amountYuan);
    if (amount === null || amount <= 0) {
      setError("面额要填大于 0 的金额");
      return;
    }
    const n = Number(maxUses);
    if (!Number.isInteger(n) || n < 1) {
      setError("人数上限要是正整数");
      return;
    }
    let expiresAt: number | null = null;
    if (expires) {
      const d = new Date(expires + "T23:59:59+08:00");
      if (!isNaN(d.getTime())) expiresAt = d.getTime();
    }
    setBusy(true);
    try {
      const rec = await api<any>("/api/admin/redeem-codes", { body: { code: cc || undefined, amount, maxUses: n, note: note.trim(), expiresAt } });
      setCreated(rec);
      setCustomCode("");
      setAmountYuan("");
      setNote("");
      setExpires("");
      setLocalTick((t) => t + 1);
    } catch (e: any) {
      setError(e?.message || "生成失败");
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string, okMsg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMsg);
    } catch {
      toast("复制失败，请手动选中复制", { danger: true });
    }
  };

  const active = codes.filter((i) => !i.revoked && i.uses < i.maxUses && (!i.expiresAt || i.expiresAt > Date.now()));
  const inactive = codes.filter((i) => !active.includes(i));
  const statusOf = (i: any) => (i.revoked ? "已作废" : i.uses >= i.maxUses ? "已用完" : i.expiresAt && i.expiresAt < Date.now() ? "已过期" : "可用");

  const renderItem = (i: any) => (
    <li key={i.code} className="rounded-2xl bg-panel px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[15px] font-semibold text-ink">{i.code}</span>
        <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[12px] font-medium text-accent-text">{fmtMoney(i.amount)}</span>
        <span className={cls("rounded-full px-2 py-0.5 text-[12px]", statusOf(i) === "可用" ? "bg-ok-soft text-ok-text" : "bg-sunken text-ink-3")}>{statusOf(i)}</span>
        <span className="ml-auto flex gap-1">
          <button type="button" className="min-h-8 rounded-lg px-2.5 text-[13px] text-ink-2 hover:bg-selected" onClick={() => copy(i.code, "兑换码已复制")}>
            复制兑换码
          </button>
          {!i.revoked && (
            <button type="button" className="min-h-8 rounded-lg px-2.5 text-[13px] text-danger hover:bg-selected" onClick={() => setRevoking(i)}>
              作废
            </button>
          )}
        </span>
      </div>
      <div className="mt-1 text-[12.5px] text-ink-3">
        已兑换 {i.uses} / {i.maxUses}
        {i.expiresAt ? ` · 有效期至 ${fmtDate(i.expiresAt)}` : ""}
        {i.note ? ` · ${i.note}` : ""}
        {i.usedBy?.length ? ` · 已兑换的：${i.usedBy.join("、")}` : ""}
      </div>
    </li>
  );

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <RechargeCard />
      <section className="rounded-2xl bg-panel px-4 py-4">
        <h2 className="text-[16px] font-semibold text-ink">生成兑换码</h2>
        <p className="mt-1 text-[13px] text-ink-3">同学在「充值」页面输入兑换码即可把面额加到余额（每个账号每个兑换码只能兑换一次）。兑换码可以自定义，也可以留空随机生成。</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <div className="col-span-2">
            <label className="xz-label" htmlFor="rd-code">兑换码（选填，留空随机生成）</label>
            <input id="rd-code" className="xz-input font-mono" maxLength={32} value={customCode} onChange={(e) => setCustomCode(e.target.value)} placeholder="例如 WELCOME50（3–32 位字母、数字、下划线或短横线）" />
          </div>
          <div>
            <label className="xz-label" htmlFor="rd-amount">面额（元）</label>
            <input id="rd-amount" className="xz-input" inputMode="decimal" value={amountYuan} onChange={(e) => setAmountYuan(e.target.value)} placeholder="例如 5" />
          </div>
          <div>
            <label className="xz-label" htmlFor="rd-max">人数上限</label>
            <input id="rd-max" className="xz-input" inputMode="numeric" value={maxUses} onChange={(e) => setMaxUses(e.target.value)} />
          </div>
          <div>
            <label className="xz-label" htmlFor="rd-exp">有效期至（选填）</label>
            <input id="rd-exp" className="xz-input" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </div>
          <div>
            <label className="xz-label" htmlFor="rd-note">备注（选填）</label>
            <input id="rd-note" className="xz-input" maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} placeholder="只有管理员看得到" />
          </div>
        </div>
        {error && <div role="alert" className="mt-2 rounded-xl bg-danger-soft px-3.5 py-2.5 text-[14px] text-danger-text">{error}</div>}
        <div className="mt-3 flex justify-end">
          <button type="button" disabled={busy} className="min-h-11 rounded-[10px] bg-accent px-5 text-[15px] text-on-accent disabled:opacity-60" onClick={create}>生成</button>
        </div>
      </section>
      <section>
        <h2 className="text-[15px] font-semibold text-ink">兑换码</h2>
        {active.length === 0 && <p className="mt-2 text-[14px] text-ink-3">没有还能用的兑换码。</p>}
        <ul className="mt-2 flex flex-col gap-2">{active.map(renderItem)}</ul>
        {inactive.length > 0 && (
          <details className="mt-3">
            <summary className="cursor-pointer text-[13.5px] text-ink-3 hover:text-ink-2">还有 {inactive.length} 个已用完、过期或作废的</summary>
            <ul className="mt-2 flex flex-col gap-2">{inactive.map(renderItem)}</ul>
          </details>
        )}
      </section>

      {created && (
        <Dialog open onClose={() => setCreated(null)} label="兑换码已生成">
          <div className="flex flex-col gap-3 p-1">
            <h2 className="text-[17px] font-semibold text-ink">兑换码已生成</h2>
            <div className="rounded-2xl bg-panel px-4 py-3 text-center">
              <div className="font-mono text-[24px] font-bold tracking-wider text-ink">{created.code}</div>
              <div className="mt-1 text-[13.5px] text-ink-3">面额 {fmtMoney(created.amount)}</div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="min-h-11 rounded-[10px] bg-sunken px-4 text-[15px] text-ink hover:bg-selected" onClick={() => setCreated(null)}>关闭</button>
              <button type="button" className="min-h-11 rounded-[10px] bg-accent px-4 text-[15px] text-on-accent" onClick={() => copy(created.code, "兑换码已复制")}>复制兑换码</button>
            </div>
          </div>
        </Dialog>
      )}
      <ConfirmDialog
        open={!!revoking}
        title={revoking ? `作废兑换码 ${revoking.code}？` : ""}
        message="作废后不能再用它兑换余额；已经兑换过的余额不受影响。"
        confirmText="作废"
        danger
        onCancel={() => setRevoking(null)}
        onConfirm={async () => {
          if (!revoking) return;
          try {
            await api(`/api/admin/redeem-codes/${encodeURIComponent(revoking.code)}`, { method: "DELETE" });
            toast("兑换码已作废");
          } catch (e: any) {
            toast(e?.message || "作废失败", { danger: true });
          }
          setRevoking(null);
          setLocalTick((t) => t + 1);
        }}
      />
    </div>
  );
}

// ===========================================================================
// Third-party login: TouchFish Auth (OIDC)
// ===========================================================================

function AuthTab() {
  const [cfg, setCfg] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    api<any>("/api/admin/auth")
      .then((d) => setCfg(d))
      .catch((e: any) => toast(e?.message || "加载失败", { danger: true }))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    load();
  }, []);

  const patch = (p: any) => setCfg((c: any) => ({ ...c, ...p }));

  const save = async () => {
    setError(null);
    setSaving(true);
    try {
      const body: any = {
        enabled: !!cfg.enabled,
        baseUrl: cfg.baseUrl,
        clientId: cfg.clientId,
        scopes: cfg.scopes,
        allowRegister: !!cfg.allowRegister,
        redirectUri: cfg.redirectUri,
      };
      if (secret.trim()) body.clientSecret = secret.trim();
      const d = await api<any>("/api/admin/auth", { method: "PUT", body });
      setCfg(d);
      setSecret("");
      toast("登录认证设置已保存");
    } catch (e: any) {
      setError(e?.message || "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const clearSecret = async () => {
    setSaving(true);
    try {
      const d = await api<any>("/api/admin/auth", { method: "PUT", body: { clearSecret: true } });
      setCfg(d);
      toast("已清除 Client Secret（改为公开客户端 + PKCE）");
    } catch (e: any) {
      toast(e?.message || "操作失败", { danger: true });
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    try {
      const res = await api<any>("/api/admin/auth/test", { body: { baseUrl: cfg.baseUrl } });
      toast(res.ok ? `${res.message}${res.issuer ? `：${res.issuer}` : ""}` : res.message, { danger: !res.ok, ms: 5000 });
    } catch (e: any) {
      toast(e?.message || "测试失败", { danger: true });
    } finally {
      setTesting(false);
    }
  };

  if (loading && !cfg) {
    return <div className="flex justify-center py-12 text-ink-3"><Spinner size={22} /></div>;
  }
  if (!cfg) return null;

  return (
    <div className="flex flex-col gap-5">
      <section className="rounded-2xl bg-panel px-4 py-4">
        <h2 className="text-[16px] font-semibold text-ink">TouchFish Auth 登录（OIDC）</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-3">
          接入 TouchFish Auth 后，登录页会多出「使用 TouchFish Auth 登录」按钮：同学在 TouchFish Auth 完成授权后回到本站，首次登录自动创建本站账号（也可关闭自动创建，只允许已绑定的账号登录）。使用 OAuth 2.0 授权码 + PKCE（S256）；机密客户端可再填 Client Secret。
        </p>
        <div className="mt-3 flex items-center gap-3">
          <Switch checked={!!cfg.enabled} onChange={(v) => patch({ enabled: v })} label="启用 TouchFish Auth 登录" />
          <span className="text-[14.5px] text-ink">启用 TouchFish Auth 登录</span>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="xz-label" htmlFor="tf-base">TouchFish Auth 地址</label>
            <input id="tf-base" className="xz-input font-mono text-[13.5px]" value={cfg.baseUrl || ""} onChange={(e) => patch({ baseUrl: e.target.value })} placeholder="例如 http://127.0.0.1:8010" />
            <div className="xz-hint">TouchFish Auth 的对外地址（与它的 AUTH_BASE_URL / issuer 一致）。</div>
          </div>
          <div>
            <label className="xz-label" htmlFor="tf-client">Client ID</label>
            <input id="tf-client" className="xz-input font-mono text-[13.5px]" value={cfg.clientId || ""} onChange={(e) => patch({ clientId: e.target.value })} placeholder="在 TouchFish Auth 创建 OAuth 应用后得到的 client_id" />
          </div>
          <div>
            <label className="xz-label" htmlFor="tf-secret">Client Secret{cfg.hasSecret ? `（已设置 ${cfg.secretHint}）` : "（选填）"}</label>
            <input id="tf-secret" className="xz-input font-mono text-[13.5px]" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={cfg.hasSecret ? "留空保持不变" : "公开客户端（PKCE）可留空"} />
            <div className="xz-hint">公开客户端走 PKCE（不需要 Secret）；机密客户端填创建应用时给出的 client_secret。</div>
            {cfg.hasSecret && (
              <button type="button" className="mt-1.5 min-h-8 rounded-lg px-2 text-[13px] text-danger hover:bg-selected" onClick={clearSecret}>清除已保存的 Secret</button>
            )}
          </div>
          <div>
            <label className="xz-label" htmlFor="tf-scopes">权限范围（scope）</label>
            <input id="tf-scopes" className="xz-input font-mono text-[13.5px]" value={cfg.scopes || ""} onChange={(e) => patch({ scopes: e.target.value })} placeholder="openid profile email" />
            <div className="xz-hint">只需要 openid profile email（用于读取用户名与昵称）。</div>
          </div>
          <div className="sm:col-span-2">
            <label className="xz-label" htmlFor="tf-redir">回调地址（选填，留空用自动地址）</label>
            <div className="flex gap-2">
              <input id="tf-redir" className="xz-input min-w-0 flex-1 font-mono text-[13px]" value={cfg.redirectUri || ""} onChange={(e) => patch({ redirectUri: e.target.value })} placeholder={cfg.callbackUrl} />
              <button
                type="button"
                className="min-h-11 shrink-0 rounded-[10px] bg-sunken px-3 text-[13.5px] text-ink hover:bg-selected"
                onClick={() => {
                  navigator.clipboard?.writeText(cfg.effectiveRedirectUri || "").catch(() => {});
                  toast("回调地址已复制");
                }}
              >
                复制回调地址
              </button>
            </div>
            <div className="xz-hint">
              在 TouchFish Auth 创建 OAuth 应用（管理后台或「开发者」）时，回调地址填为：<span className="font-mono text-ink-2">{cfg.effectiveRedirectUri}</span>（必须逐字符一致）。
            </div>
          </div>
          <div className="flex items-center gap-3 sm:col-span-2">
            <Switch checked={!!cfg.allowRegister} onChange={(v) => patch({ allowRegister: v })} label="首次登录自动创建账号" />
            <span className="text-[14.5px] text-ink">TouchFish 账号首次登录时自动创建本站账号（初始余额按「初始余额」设置）</span>
          </div>
        </div>
        {error && <div role="alert" className="mt-2 rounded-xl bg-danger-soft px-3.5 py-2.5 text-[14px] text-danger-text">{error}</div>}
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <button type="button" disabled={testing} onClick={test} className="min-h-11 rounded-[10px] bg-sunken px-4 text-[14.5px] text-ink hover:bg-selected disabled:opacity-60">
            {testing ? "正在测试…" : "测试连接"}
          </button>
          <button type="button" disabled={saving} onClick={save} className="min-h-11 rounded-[10px] bg-accent px-5 text-[15px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60">
            {saving ? "正在保存…" : "保存设置"}
          </button>
        </div>
      </section>
      <CaptchaCard />
      <EmailCard />
    </div>
  );
}

// ===========================================================================
// Captcha settings
// ===========================================================================

function CaptchaCard() {
  const [cfg, setCfg] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    api<any>("/api/admin/captcha")
      .then(setCfg)
      .catch((e: any) => toast(e?.message || "加载失败", { danger: true }))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    load();
  }, []);
  const patch = (p: any) => setCfg((c: any) => ({ ...c, ...p }));

  const save = async () => {
    setError(null);
    setSaving(true);
    try {
      const body: any = { provider: cfg.provider, siteKey: cfg.siteKey, onLogin: !!cfg.onLogin, onRegister: !!cfg.onRegister };
      if (secret.trim()) body.secretKey = secret.trim();
      const d = await api<any>("/api/admin/captcha", { method: "PUT", body });
      setCfg(d);
      setSecret("");
      toast("验证码设置已保存");
    } catch (e: any) {
      setError(e?.message || "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const clearSecret = async () => {
    try {
      const d = await api<any>("/api/admin/captcha", { method: "PUT", body: { clearSecret: true } });
      setCfg(d);
      toast("已清除 Secret Key");
    } catch (e: any) {
      toast(e?.message || "操作失败", { danger: true });
    }
  };

  if (loading && !cfg) return <div className="flex justify-center py-8 text-ink-3"><Spinner size={20} /></div>;
  if (!cfg) return null;
  const external = cfg.provider === "turnstile" || cfg.provider === "hcaptcha";

  return (
    <section className="rounded-2xl bg-panel px-4 py-4">
      <h2 className="text-[16px] font-semibold text-ink">验证码（登录 / 注册）</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-3">
        支持 Cloudflare Turnstile、hCaptcha 和内置图形验证码，可分别配置登录与注册是否需要验证。验证码类型为「关闭」或对应开关未开启时不需要验证。
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="xz-label" htmlFor="cap-provider">验证码类型</label>
          <select id="cap-provider" className="xz-input" value={cfg.provider} onChange={(e) => patch({ provider: e.target.value })}>
            <option value="off">关闭</option>
            <option value="turnstile">Cloudflare Turnstile</option>
            <option value="hcaptcha">hCaptcha</option>
            <option value="image">图形验证码（内置）</option>
          </select>
        </div>
        {external ? (
          <div>
            <label className="xz-label" htmlFor="cap-site">Site Key</label>
            <input id="cap-site" className="xz-input font-mono text-[13.5px]" value={cfg.siteKey || ""} onChange={(e) => patch({ siteKey: e.target.value })} placeholder="Turnstile / hCaptcha 的 site key" />
          </div>
        ) : (
          <div />
        )}
        {external && (
          <div>
            <label className="xz-label" htmlFor="cap-secret">Secret Key{cfg.hasSecret ? `（已设置 ${cfg.secretHint}）` : ""}</label>
            <input id="cap-secret" className="xz-input font-mono text-[13.5px]" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={cfg.hasSecret ? "留空保持不变" : "siteverify 用的 secret"} />
            {cfg.hasSecret && (
              <button type="button" className="mt-1.5 min-h-8 rounded-lg px-2 text-[13px] text-danger hover:bg-selected" onClick={clearSecret}>清除已保存的 Secret</button>
            )}
          </div>
        )}
        <div className="flex items-center gap-3">
          <Switch checked={!!cfg.onLogin} onChange={(v) => patch({ onLogin: v })} label="登录需要验证码" />
          <span className="text-[14.5px] text-ink">登录需要验证码</span>
        </div>
        <div className="flex items-center gap-3">
          <Switch checked={!!cfg.onRegister} onChange={(v) => patch({ onRegister: v })} label="注册需要验证码" />
          <span className="text-[14.5px] text-ink">注册需要验证码</span>
        </div>
      </div>
      {error && <div role="alert" className="mt-2 rounded-xl bg-danger-soft px-3.5 py-2.5 text-[14px] text-danger-text">{error}</div>}
      <div className="mt-3 flex justify-end">
        <button type="button" disabled={saving} onClick={save} className="min-h-11 rounded-[10px] bg-accent px-5 text-[15px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60">
          {saving ? "正在保存…" : "保存验证码设置"}
        </button>
      </div>
    </section>
  );
}

// ===========================================================================
// Email / SMTP settings
// ===========================================================================

function EmailCard() {
  const [cfg, setCfg] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pw, setPw] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [testTo, setTestTo] = useState("");
  const [testing, setTesting] = useState(false);
  const [outbox, setOutbox] = useState<any[] | null>(null);

  const load = () => {
    setLoading(true);
    api<any>("/api/admin/email")
      .then(setCfg)
      .catch((e: any) => toast(e?.message || "加载失败", { danger: true }))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    load();
  }, []);
  const patch = (p: any) => setCfg((c: any) => ({ ...c, ...p }));

  const loadOutbox = () => {
    api<any>("/api/admin/email/outbox")
      .then((d) => setOutbox(d.emails || []))
      .catch((e: any) => toast(e?.message || "加载失败", { danger: true }));
  };

  const save = async () => {
    setError(null);
    setSaving(true);
    try {
      const body: any = {
        smtpHost: cfg.smtpHost,
        smtpPort: cfg.smtpPort,
        smtpUsername: cfg.smtpUsername,
        smtpFrom: cfg.smtpFrom,
        smtpTls: cfg.smtpTls,
        emailRequired: !!cfg.emailRequired,
        emailVerifyRequired: !!cfg.emailVerifyRequired,
        emailDevMode: !!cfg.emailDevMode,
      };
      if (pw) body.smtpPassword = pw;
      const d = await api<any>("/api/admin/email", { method: "PUT", body });
      setCfg(d);
      setPw("");
      toast("邮件设置已保存");
    } catch (e: any) {
      setError(e?.message || "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const clearPassword = async () => {
    try {
      const d = await api<any>("/api/admin/email", { method: "PUT", body: { clearPassword: true } });
      setCfg(d);
      toast("已清除 SMTP 密码");
    } catch (e: any) {
      toast(e?.message || "操作失败", { danger: true });
    }
  };

  const sendTest = async () => {
    if (!testTo.trim()) {
      toast("请输入收件邮箱", { danger: true });
      return;
    }
    setTesting(true);
    try {
      const res = await api<any>("/api/admin/email/test", { body: { to: testTo.trim() } });
      toast(res.message || (res.ok ? "测试邮件已发送" : "发送失败"), { danger: !res.ok, ms: 5000 });
      if (outbox) loadOutbox();
    } catch (e: any) {
      toast(e?.message || "测试失败", { danger: true });
    } finally {
      setTesting(false);
    }
  };

  if (loading && !cfg) return <div className="flex justify-center py-8 text-ink-3"><Spinner size={20} /></div>;
  if (!cfg) return null;

  return (
    <section className="rounded-2xl bg-panel px-4 py-4">
      <h2 className="text-[16px] font-semibold text-ink">邮件与邮箱验证（SMTP）</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-3">
        配置 SMTP 后可用于发送邮箱验证码。开启「必须完成邮箱验证才能登录」后，注册会先发送 6 位验证码，未验证的账号登录时会被引导回验证步骤；TouchFish Auth 登录会按用户已验证的邮箱匹配已有账号。
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="xz-label" htmlFor="em-host">SMTP 服务器</label>
          <input id="em-host" className="xz-input font-mono text-[13.5px]" value={cfg.smtpHost || ""} onChange={(e) => patch({ smtpHost: e.target.value })} placeholder="例如 smtp.qq.com" />
        </div>
        <div>
          <label className="xz-label" htmlFor="em-port">端口</label>
          <input id="em-port" className="xz-input" inputMode="numeric" value={cfg.smtpPort || ""} onChange={(e) => patch({ smtpPort: e.target.value })} placeholder="587" />
        </div>
        <div>
          <label className="xz-label" htmlFor="em-user">用户名</label>
          <input id="em-user" className="xz-input font-mono text-[13.5px]" value={cfg.smtpUsername || ""} onChange={(e) => patch({ smtpUsername: e.target.value })} placeholder="通常是完整邮箱地址" />
        </div>
        <div>
          <label className="xz-label" htmlFor="em-pass">密码 / 授权码{cfg.hasPassword ? `（已设置 ${cfg.passwordHint}）` : ""}</label>
          <input id="em-pass" className="xz-input font-mono text-[13.5px]" type="password" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} placeholder={cfg.hasPassword ? "留空保持不变" : "SMTP 密码或授权码"} />
          {cfg.hasPassword && (
            <button type="button" className="mt-1.5 min-h-8 rounded-lg px-2 text-[13px] text-danger hover:bg-selected" onClick={clearPassword}>清除已保存的密码</button>
          )}
        </div>
        <div>
          <label className="xz-label" htmlFor="em-from">发件人</label>
          <input id="em-from" className="xz-input" value={cfg.smtpFrom || ""} onChange={(e) => patch({ smtpFrom: e.target.value })} placeholder="例如 noreply@example.com（留空用用户名）" />
        </div>
        <div>
          <label className="xz-label" htmlFor="em-tls">加密方式</label>
          <select id="em-tls" className="xz-input" value={cfg.smtpTls} onChange={(e) => patch({ smtpTls: e.target.value })}>
            <option value="starttls">STARTTLS（常用，端口 587）</option>
            <option value="ssl">SSL/TLS（端口 465）</option>
            <option value="none">不加密</option>
          </select>
        </div>
        <div className="flex items-center gap-3">
          <Switch checked={!!cfg.emailRequired} onChange={(v) => patch({ emailRequired: v })} label="注册必须填写邮箱" />
          <span className="text-[14.5px] text-ink">注册必须填写邮箱</span>
        </div>
        <div className="flex items-center gap-3">
          <Switch checked={!!cfg.emailVerifyRequired} onChange={(v) => patch({ emailVerifyRequired: v })} label="必须完成邮箱验证才能登录" />
          <span className="text-[14.5px] text-ink">必须完成邮箱验证才能登录</span>
        </div>
        <div className="flex items-center gap-3 sm:col-span-2">
          <Switch checked={!!cfg.emailDevMode} onChange={(v) => patch({ emailDevMode: v })} label="调试模式（不发真实邮件）" />
          <span className="text-[14.5px] text-ink">调试模式：不发真实邮件，验证码写入站内发件箱（方便测试）</span>
        </div>
      </div>
      {error && <div role="alert" className="mt-2 rounded-xl bg-danger-soft px-3.5 py-2.5 text-[14px] text-danger-text">{error}</div>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input className="xz-input min-w-[12rem] flex-1" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="测试收件邮箱" aria-label="测试收件邮箱" />
        <button type="button" disabled={testing} onClick={sendTest} className="min-h-11 rounded-[10px] bg-sunken px-4 text-[14.5px] text-ink hover:bg-selected disabled:opacity-60">
          {testing ? "正在发送…" : "发送测试邮件"}
        </button>
        <button type="button" onClick={() => (outbox ? setOutbox(null) : loadOutbox())} className="min-h-11 rounded-[10px] bg-sunken px-4 text-[14.5px] text-ink hover:bg-selected">
          {outbox ? "收起发件箱" : "查看发件箱"}
        </button>
        <button type="button" disabled={saving} onClick={save} className="ml-auto min-h-11 rounded-[10px] bg-accent px-5 text-[15px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60">
          {saving ? "正在保存…" : "保存邮件设置"}
        </button>
      </div>
      {outbox && (
        <div className="mt-3 flex flex-col gap-2">
          {outbox.length === 0 && <p className="text-[13.5px] text-ink-3">发件箱是空的（只有调试模式下发送的邮件会出现在这里）。</p>}
          {outbox.map((m) => (
            <div key={m.id} className="rounded-xl bg-canvas px-3.5 py-2.5 text-[13.5px]">
              <div className="flex flex-wrap items-center gap-2 text-ink-2">
                <span className="font-medium text-ink">{m.subject}</span>
                <span className="text-ink-3">→ {m.to}</span>
                <span className="ml-auto text-[12px] text-ink-3">{fmtDateTime(m.createdAt)}</span>
              </div>
              <div className="mt-1 whitespace-pre-wrap break-words text-[13px] text-ink-3">{m.body}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// ===========================================================================
// Skills (private skills)
// ===========================================================================

function SkillsTab() {
  const [list, setList] = useState<any[] | null>(null);
  const [saving, setSaving] = useState(false);

  const load = () => {
    api<any>("/api/admin/skills")
      .then((d) => setList(d.skills || []))
      .catch((e: any) => toast(e?.message || "加载失败", { danger: true }));
  };
  useEffect(() => {
    load();
  }, []);

  const toggle = async (name: string, makePrivate: boolean) => {
    if (!list) return;
    const next = list.map((s) => (s.name === name ? { ...s, private: makePrivate } : s));
    setList(next);
    setSaving(true);
    try {
      const d = await api<any>("/api/admin/skills", { method: "PUT", body: { private: next.filter((s) => s.private).map((s) => s.name) } });
      setList(d.skills || next);
      toast("已保存");
    } catch (e: any) {
      toast(e?.message || "保存失败", { danger: true });
      load();
    } finally {
      setSaving(false);
    }
  };

  if (!list) return <div className="flex justify-center py-12 text-ink-3"><Spinner size={22} /></div>;

  return (
    <section className="rounded-2xl bg-panel px-4 py-4">
      <h2 className="text-[16px] font-semibold text-ink">Skills（技能）</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-3">
        默认所有 Skill 都是「公开」：模型加载技能时，加载内容可在前端步骤里展开查看。设为「私密」后，技能内容仍提供给模型使用，但不会出现在聊天界面中——步骤里只显示占位文字且不能展开。
      </p>
      <ul className="mt-3 flex flex-col gap-2">
        {list.map((s) => (
          <li key={s.name} className="flex items-center gap-3 rounded-xl bg-canvas px-3.5 py-2.5">
            <span className="min-w-0 flex-1">
              <span className="block text-[14.5px] font-medium text-ink">{s.label}</span>
              <span className="block font-mono text-[12px] text-ink-3">{s.name}</span>
            </span>
            <Switch checked={!s.private} onChange={(v) => toggle(s.name, !v)} label={`${s.label} 公开`} />
            <span className={cls("w-14 shrink-0 text-right text-[13.5px]", s.private ? "font-medium text-accent-text" : "text-ink-2")}>{s.private ? "私密" : "公开"}</span>
          </li>
        ))}
      </ul>
      {saving && <div className="mt-2 text-[12.5px] text-ink-3">正在保存…</div>}
    </section>
  );
}
