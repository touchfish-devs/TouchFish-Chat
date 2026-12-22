import { useEffect, useState } from "react";
import { api, ApiError } from "../api/client";
import { Logo } from "../components/Logo";
import { IconBook, IconCards, IconCode, IconGlobe, IconShield, IconSpark } from "../components/icons";
import { Spinner } from "../components/ui";
import { cls } from "../lib/format";
import { navigate } from "../lib/router";
import { toast, useApp } from "../store";
import type { User } from "../types";

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  denied: "已取消 TouchFish Auth 授权",
  state_expired: "登录请求已过期，请重新点击登录",
  token_failed: "TouchFish Auth 登录失败（换取令牌失败），请稍后重试",
  userinfo_failed: "TouchFish Auth 登录失败（读取用户信息失败），请稍后重试",
  provider_error: "TouchFish Auth 返回错误，请稍后重试",
  network_error: "无法连接 TouchFish Auth，请稍后重试",
  invalid_request: "TouchFish Auth 登录请求不完整，请重新尝试",
  not_registered: "该 TouchFish 账号尚未在本站开通（管理员关闭了自动创建账号），请先注册或联系管理员",
  disabled: "账号已停用，请联系管理员",
  not_configured: "TouchFish Auth 登录尚未配置，请联系管理员",
};

function safeNextParam(): string {
  try {
    const n = new URLSearchParams(window.location.search).get("next") || "";
    if (n.startsWith("/") && !n.startsWith("//")) return n;
  } catch {}
  return "";
}

export function LoginPage() {
  const brandName = useApp((s) => s.site?.brandName || "TF AI");
  const [mode, setMode] = useState<"login" | "register">("login");
  const [options, setOptions] = useState<{ open: boolean; needInvite: boolean; registerGift: number; touchfish?: boolean } | null>(null);
  const [invite, setInvite] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // app.css sets html{touch-action:pinch-zoom} for the app shell; the login page scrolls
    // the document itself, so allow touch panning while it is mounted.
    document.documentElement.dataset.login = "";
    return () => {
      delete document.documentElement.dataset.login;
    };
  }, []);

  useEffect(() => {
    api<{ open: boolean; needInvite: boolean; registerGift: number; touchfish?: boolean }>("/auth/options")
      .then((o) => {
        setOptions(o);
        if (o.needInvite) setMode("register");
      })
      .catch(() => setOptions({ open: true, needInvite: false, registerGift: 0, touchfish: false }));
    const p = new URLSearchParams(window.location.search);
    const inv = p.get("invite");
    if (inv) {
      setInvite(inv.toUpperCase());
      setMode("register");
    }
    const authErr = p.get("auth_error");
    if (authErr) {
      setError(AUTH_ERROR_MESSAGES[authErr] || `TouchFish Auth 登录失败（${authErr}）`);
      try {
        p.delete("auth_error");
        const qs = p.toString();
        window.history.replaceState(null, "", window.location.pathname + (qs ? "?" + qs : "") + window.location.hash);
      } catch {}
    }
  }, []);

  const enter = async (user: User) => {
    useApp.getState().setUser(user);
    await Promise.all([
      useApp.getState().refreshModels().catch(() => {}),
      useApp.getState().loadChats().catch(() => {}),
      useApp.getState().loadMemorySummary().catch(() => {}),
      useApp.getState().loadNotices().catch(() => {}),
    ]);
    let nextPath = "/";
    try {
      const n = new URLSearchParams(window.location.search).get("next") || "";
      if (n.startsWith("/") && !n.startsWith("//")) nextPath = n;
    } catch {}
    navigate(nextPath, { replace: true });
    if (!user.guideRead && nextPath === "/") {
      useApp.getState().openManual({ tab: 0, visitor: false });
    }
  };

  const submit = async () => {
    setError(null);
    if (!username.trim()) {
      setError("请填写用户名");
      return;
    }
    if (password.length < 8) {
      setError("密码至少 8 位");
      return;
    }
    setBusy(true);
    try {
      if (mode === "login") {
        const user = await api<User>("/auth/login", { body: { username: username.trim(), password } });
        await enter(user);
      } else {
        if (password !== password2) {
          setError("两次输入的密码不一致");
          return;
        }
        const user = await api<User>("/auth/register", {
          body: { username: username.trim(), displayName: displayName.trim() || username.trim(), password, code: invite.trim() || undefined },
        });
        await enter(user);
      }
    } catch (e: any) {
      setError(e?.message || "操作失败，请稍后再试");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="xz-login-bg h-dvh w-full overflow-y-auto overscroll-contain scroll-thin">
      <div className="mx-auto flex min-h-full w-full max-w-[68rem] flex-col lg:flex-row">
        {/* hero */}
        <div className="flex flex-1 flex-col justify-center px-6 pb-4 pt-12 sm:px-10 lg:py-16">
          <div className="rise flex items-center gap-2.5">
            <span className="shrink-0 text-ink"><Logo size={40} /></span>
            <span className="min-w-0 truncate text-[24px] font-semibold tracking-tight text-ink">{brandName}</span>
          </div>
          <h1 className="rise mt-6 max-w-[18em] text-[30px] font-semibold leading-snug tracking-tight text-ink sm:text-[36px]" style={{ animationDelay: "40ms" }}>
            高级的 AI 对话系统。
          </h1>
          <p className="rise mt-3 text-[17px] text-ink-3" style={{ animationDelay: "80ms" }}>
            不只给答案，支持各种对话功能。
          </p>
          <ul className="rise mt-7 flex flex-col gap-3 text-[15px] text-ink-2" style={{ animationDelay: "120ms" }}>
            <li className="flex items-center gap-2.5"><IconSpark size={18} className="text-ink-3" /> 先讲通法，再讲巧解，先想再看</li>
            <li className="flex items-center gap-2.5"><IconCode size={18} className="text-ink-3" /> 精确数学验证、数学绘图与交互式演示</li>
            <li className="flex items-center gap-2.5"><IconCards size={18} className="text-ink-3" /> 划线、笔记、卡片按遗忘规律复习</li>
            <li className="flex items-center gap-2.5"><IconGlobe size={18} className="text-ink-3" /> 讲义校验与 PDF 导出！跨对话找回历史记录</li>
          </ul>
          <div className="rise mt-7" style={{ animationDelay: "160ms" }}>
            <button
              type="button"
              onClick={() => useApp.getState().openManual({ tab: 0, visitor: true })}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-[10px] border px-4 text-[14.5px] text-ink-2 hover:bg-wash"
              style={{ borderColor: "var(--line-strong)" }}
            >
              <IconBook size={17} /> 查看完整手册
            </button>
          </div>
        </div>

        {/* form card */}
        <div className="flex w-full items-start justify-center px-6 pb-14 pt-4 sm:px-10 lg:w-[26rem] lg:items-center lg:py-16">
          <div className="rise w-full max-w-[25rem] rounded-3xl bg-raised p-5 shadow-float xz-pop" style={{ border: "1px solid var(--line)" }}>
            <div className="xz-seg w-full" role="tablist">
              <button type="button" role="tab" aria-pressed={mode === "login"} className="flex-1" onClick={() => { setMode("login"); setError(null); }}>
                登录
              </button>
              <button type="button" role="tab" aria-pressed={mode === "register"} className="flex-1" onClick={() => { setMode("register"); setError(null); }}>
                注册
              </button>
            </div>

            <div className="mt-4 flex flex-col gap-3">
              <div>
                <label className="xz-label" htmlFor="login-username">用户名</label>
                <input
                  id="login-username"
                  className="xz-input"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={mode === "register" ? "2–32 位字母、数字、下划线或短横线" : "输入用户名"}
                  onKeyDown={(e) => e.key === "Enter" && submit()}
                />
              </div>
              {mode === "register" && (
                <div>
                  <label className="xz-label" htmlFor="login-name">显示名称（选填）</label>
                  <input
                    id="login-name"
                    className="xz-input"
                    value={displayName}
                    maxLength={32}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="例如你的名字"
                    onKeyDown={(e) => e.key === "Enter" && submit()}
                  />
                </div>
              )}
              <div>
                <label className="xz-label" htmlFor="login-password">密码</label>
                <input
                  id="login-password"
                  className="xz-input"
                  type="password"
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === "register" ? "至少 8 位" : "输入密码"}
                  onKeyDown={(e) => e.key === "Enter" && submit()}
                />
              </div>
              {mode === "register" && (
                <>
                  <div>
                    <label className="xz-label" htmlFor="login-pw2">确认密码</label>
                    <input
                      id="login-pw2"
                      className="xz-input"
                      type="password"
                      autoComplete="new-password"
                      value={password2}
                      onChange={(e) => setPassword2(e.target.value)}
                      placeholder="再输一遍密码"
                      onKeyDown={(e) => e.key === "Enter" && submit()}
                    />
                  </div>
                  <div>
                    <label className="xz-label" htmlFor="login-invite">
                      邀请码{options?.needInvite ? "（必填）" : "（选填）"}
                    </label>
                    <input
                      id="login-invite"
                      className="xz-input"
                      value={invite}
                      onChange={(e) => setInvite(e.target.value.toUpperCase())}
                      placeholder="管理员发给你的邀请码"
                      onKeyDown={(e) => e.key === "Enter" && submit()}
                    />
                    {options && !options.open && !invite && (
                      <div className="xz-hint">当前暂未开放自由注册，请使用邀请码注册或联系管理员。</div>
                    )}
                    {options?.registerGift ? (
                      <div className="xz-hint">注册后初始余额 ¥{Number(options.registerGift / 1_000_000).toFixed(2)}</div>
                    ) : null}
                  </div>
                </>
              )}

              {error && (
                <div role="alert" className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-[14px] text-danger-text">
                  {error}
                </div>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={submit}
                className="mt-1 inline-flex min-h-12 items-center justify-center gap-2 rounded-[12px] bg-accent text-[16px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60"
              >
                {busy && <Spinner size={16} />}
                {mode === "login" ? "登录" : "注册并登录"}
              </button>
              {options?.touchfish && (
                <>
                  <div className="flex items-center gap-2 py-0.5 text-[12.5px] text-ink-3">
                    <span className="h-px flex-1" style={{ background: "var(--line)" }} />
                    或
                    <span className="h-px flex-1" style={{ background: "var(--line)" }} />
                  </div>
                  <a
                    href={`/auth/touchfish/start?next=${encodeURIComponent(safeNextParam() || "/")}`}
                    className="inline-flex min-h-12 items-center justify-center gap-2 rounded-[12px] border px-4 text-[15px] font-medium text-ink transition-colors hover:bg-wash"
                    style={{ borderColor: "var(--line-strong)" }}
                  >
                    <IconShield size={18} /> 使用 TouchFish Auth 登录
                  </a>
                </>
              )}
              <p className="text-center text-[12.5px] leading-relaxed text-ink-3">
                Powered by TouchFish-Web-Chat(TouchFish-Chat)
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
