import { useEffect, useRef, useState } from "react";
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

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

interface LoginOptions {
  open: boolean;
  needInvite: boolean;
  registerGift: number;
  touchfish?: boolean;
  captcha?: { provider: string; siteKey: string; login: boolean; register: boolean };
  email?: { required: boolean; verifyRequired: boolean };
}

function safeNextParam(): string {
  try {
    const n = new URLSearchParams(window.location.search).get("next") || "";
    if (n.startsWith("/") && !n.startsWith("//")) return n;
  } catch {}
  return "";
}

export function LoginPage() {
  const brandName = useApp((s) => s.site?.brandName || "TF AI");
  const terms = useApp((s) => s.site?.terms || "");
  const setUi = useApp((s) => s.setUi);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [options, setOptions] = useState<LoginOptions | null>(null);
  const [invite, setInvite] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 邮箱验证（注册后 / 未验证账号登录时回到该步骤）
  const [verify, setVerify] = useState<{ username: string; email: string } | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);

  // 验证码
  const [captchaId, setCaptchaId] = useState("");
  const [captchaCode, setCaptchaCode] = useState("");
  const [captchaImage, setCaptchaImage] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaReset, setCaptchaReset] = useState(0);
  const [captchaErr, setCaptchaErr] = useState<string | null>(null);
  const captchaBoxRef = useRef<HTMLDivElement>(null);

  const captchaCfg = options?.captcha;
  const captchaProvider = captchaCfg?.provider || "off";
  const captchaRequired = !verify && !!captchaCfg && captchaProvider !== "off" && (mode === "login" ? !!captchaCfg.login : !!captchaCfg.register);
  const isImageCaptcha = captchaProvider === "image";
  const isExternalCaptcha = captchaProvider === "turnstile" || captchaProvider === "hcaptcha";

  useEffect(() => {
    // app.css sets html{touch-action:pinch-zoom} for the app shell; the login page scrolls
    // the document itself, so allow touch panning while it is mounted.
    document.documentElement.dataset.login = "";
    return () => {
      delete document.documentElement.dataset.login;
    };
  }, []);

  useEffect(() => {
    api<LoginOptions>("/auth/options")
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

  const refreshImageCaptcha = async () => {
    try {
      const res = await api<{ id: string; image: string }>("/auth/captcha");
      setCaptchaId(res.id);
      setCaptchaImage(res.image);
      setCaptchaCode("");
    } catch (e: any) {
      setCaptchaErr(e?.message || "获取图形验证码失败");
    }
  };

  useEffect(() => {
    setCaptchaCode("");
    setCaptchaId("");
    setCaptchaImage("");
    setCaptchaErr(null);
    if (!captchaRequired || !isImageCaptcha) return;
    refreshImageCaptcha();
  }, [captchaRequired, isImageCaptcha, mode, captchaReset]);

  useEffect(() => {
    setCaptchaToken("");
    if (!captchaRequired || !isExternalCaptcha) return;
    const container = captchaBoxRef.current;
    if (!container) return;
    setCaptchaErr(null);
    let cancelled = false;
    const src =
      captchaProvider === "turnstile"
        ? "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        : "https://js.hcaptcha.com/1/api.js?render=explicit";
    const load = () =>
      new Promise<void>((resolve, reject) => {
        if (document.querySelector(`script[data-xz-captcha="${src}"]`)) return resolve();
        const s = document.createElement("script");
        s.src = src;
        s.async = true;
        s.defer = true;
        s.dataset.xzCaptcha = src;
        s.onload = () => resolve();
        s.onerror = () => reject(new Error("load failed"));
        document.head.appendChild(s);
      });
    load()
      .then(() => {
        if (cancelled || !captchaBoxRef.current) return;
        const box = captchaBoxRef.current;
        box.innerHTML = "";
        const siteKey = captchaCfg?.siteKey || "";
        try {
          const w = window as any;
          if (captchaProvider === "turnstile" && w.turnstile?.render) {
            w.turnstile.render(box, {
              sitekey: siteKey,
              callback: (t: string) => {
                if (!cancelled) setCaptchaToken(t || "");
              },
              "expired-callback": () => {
                if (!cancelled) setCaptchaToken("");
              },
              "error-callback": () => {
                if (!cancelled) setCaptchaToken("");
              },
            });
          } else if (captchaProvider === "hcaptcha" && w.hcaptcha?.render) {
            w.hcaptcha.render(box, {
              sitekey: siteKey,
              callback: (t: string) => {
                if (!cancelled) setCaptchaToken(t || "");
              },
              "expired-callback": () => {
                if (!cancelled) setCaptchaToken("");
              },
              "error-callback": () => {
                if (!cancelled) setCaptchaToken("");
              },
            });
          }
        } catch {}
      })
      .catch(() => {
        if (!cancelled) setCaptchaErr("验证码组件加载失败，请检查网络或联系管理员");
      });
    return () => {
      cancelled = true;
      try {
        if (captchaBoxRef.current) captchaBoxRef.current.innerHTML = "";
      } catch {}
    };
  }, [captchaRequired, isExternalCaptcha, captchaProvider, captchaCfg?.siteKey, mode, captchaReset]);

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
    const emailVal = email.trim().toLowerCase();
    if (mode === "register") {
      if (password !== password2) {
        setError("两次输入的密码不一致");
        return;
      }
      if (emailVal && !EMAIL_RE.test(emailVal)) {
        setError("邮箱格式不正确");
        return;
      }
      if ((options?.email?.required || options?.email?.verifyRequired) && !emailVal) {
        setError("请填写邮箱");
        return;
      }
    }
    const captchaBody: any = {};
    if (captchaRequired) {
      if (isImageCaptcha) {
        if (!captchaCode.trim()) {
          setError("请填写图形验证码");
          return;
        }
        captchaBody.captchaId = captchaId;
        captchaBody.captchaCode = captchaCode.trim();
      } else {
        if (!captchaToken) {
          setError("请先完成人机验证");
          return;
        }
        captchaBody.captchaToken = captchaToken;
      }
    }
    setBusy(true);
    try {
      if (mode === "login") {
        const user = await api<User>("/auth/login", { body: { username: username.trim(), password, ...captchaBody } });
        await enter(user);
      } else {
        const res = await api<any>("/auth/register", {
          body: {
            username: username.trim(),
            displayName: displayName.trim() || username.trim(),
            password,
            email: emailVal || undefined,
            code: invite.trim() || undefined,
            ...captchaBody,
          },
        });
        if (res && res.needsVerification) {
          setVerify({ username: res.username || username.trim(), email: res.email || "" });
          setVerifyCode("");
          setVerifyMsg("验证码已发送到你的邮箱，请查收并输入 6 位验证码完成邮箱验证。");
          return;
        }
        await enter(res as User);
      }
    } catch (e: any) {
      if (mode === "login" && e instanceof ApiError && e.code === "email_unverified") {
        setVerify({ username: e.body?.username || username.trim(), email: e.body?.email || "" });
        setVerifyCode("");
        setVerifyMsg("该账号的邮箱尚未验证，请输入发送到邮箱的验证码；没收到可以重新发送。");
        setError(null);
        return;
      }
      setError(e?.message || "操作失败，请稍后再试");
      if (captchaRequired) {
        if (isImageCaptcha) refreshImageCaptcha();
        else setCaptchaReset((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
  };

  const doVerify = async () => {
    if (!verify) return;
    setError(null);
    if (!/^\d{6}$/.test(verifyCode.trim())) {
      setError("请输入 6 位邮箱验证码");
      return;
    }
    setVerifyBusy(true);
    try {
      const user = await api<User>("/auth/verify-email", { body: { username: verify.username, code: verifyCode.trim() } });
      await enter(user);
    } catch (e: any) {
      setError(e?.message || "验证失败");
    } finally {
      setVerifyBusy(false);
    }
  };

  const doResend = async () => {
    if (!verify) return;
    setError(null);
    setVerifyBusy(true);
    try {
      const res = await api<any>("/auth/resend-verification", { body: { username: verify.username } });
      if (res.emailVerified) setVerifyMsg("该账号邮箱已完成验证，请返回登录。");
      else setVerifyMsg(`验证码已重新发送${res.email ? `至 ${res.email}` : ""}，请查收。`);
    } catch (e: any) {
      setError(e?.message || "发送失败");
    } finally {
      setVerifyBusy(false);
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
              <button type="button" role="tab" aria-pressed={mode === "login"} className="flex-1" onClick={() => { setMode("login"); setError(null); setVerify(null); setVerifyMsg(null); }}>
                登录
              </button>
              <button type="button" role="tab" aria-pressed={mode === "register"} className="flex-1" onClick={() => { setMode("register"); setError(null); setVerify(null); setVerifyMsg(null); }}>
                注册
              </button>
            </div>

            <div className="mt-4 flex flex-col gap-3">
              {verify ? (
                <>
                  <div>
                    <div className="text-[15px] font-medium text-ink">验证邮箱</div>
                    <p className="mt-1 text-[13.5px] leading-relaxed text-ink-3">
                      账号 <span className="font-medium text-ink-2">{verify.username}</span>
                      {verify.email ? <>（{verify.email}）</> : null} 需要完成邮箱验证才能登录。
                    </p>
                  </div>
                  {verifyMsg && <div className="rounded-xl bg-panel px-3.5 py-2.5 text-[13.5px] text-ink-2">{verifyMsg}</div>}
                  <div>
                    <label className="xz-label" htmlFor="verify-code">邮箱验证码（6 位）</label>
                    <input
                      id="verify-code"
                      className="xz-input tracking-[0.3em]"
                      inputMode="numeric"
                      maxLength={6}
                      value={verifyCode}
                      onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="000000"
                      onKeyDown={(e) => e.key === "Enter" && doVerify()}
                    />
                  </div>
                  {error && (
                    <div role="alert" className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-[14px] text-danger-text">
                      {error}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={verifyBusy}
                    onClick={doVerify}
                    className="mt-1 inline-flex min-h-12 items-center justify-center gap-2 rounded-[12px] bg-accent text-[16px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60"
                  >
                    {verifyBusy && <Spinner size={16} />}
                    验证并登录
                  </button>
                  <div className="flex items-center justify-between gap-2">
                    <button type="button" disabled={verifyBusy} onClick={doResend} className="min-h-10 rounded-[10px] px-2 text-[14px] text-accent-text hover:bg-wash disabled:opacity-60">
                      重新发送验证码
                    </button>
                    <button
                      type="button"
                      disabled={verifyBusy}
                      onClick={() => {
                        setVerify(null);
                        setError(null);
                        setVerifyMsg(null);
                      }}
                      className="min-h-10 rounded-[10px] px-2 text-[14px] text-ink-2 hover:bg-wash"
                    >
                      返回登录
                    </button>
                  </div>
                </>
              ) : (
                <>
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
                      <label className="xz-label" htmlFor="login-email">
                        邮箱{options?.email && (options.email.required || options.email.verifyRequired) ? "（必填）" : "（选填）"}
                      </label>
                      <input
                        id="login-email"
                        className="xz-input"
                        type="email"
                        autoComplete="email"
                        value={email}
                        maxLength={120}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={options?.email?.verifyRequired ? "用于接收邮箱验证码" : "example@mail.com"}
                        onKeyDown={(e) => e.key === "Enter" && submit()}
                      />
                      {options?.email?.verifyRequired && <div className="xz-hint">注册后需要完成邮箱验证才能登录</div>}
                    </div>
                  )}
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

                  {captchaRequired && isImageCaptcha && (
                    <div>
                      <label className="xz-label" htmlFor="login-cap">图形验证码</label>
                      <div className="flex items-center gap-2">
                        <input
                          id="login-cap"
                          className="xz-input min-w-0 flex-1 tracking-[0.3em]"
                          maxLength={4}
                          value={captchaCode}
                          onChange={(e) => setCaptchaCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4))}
                          placeholder="输入右侧字符"
                          onKeyDown={(e) => e.key === "Enter" && submit()}
                        />
                        <button
                          type="button"
                          title="点击刷新验证码"
                          aria-label="刷新图形验证码"
                          onClick={() => refreshImageCaptcha()}
                          className="shrink-0 overflow-hidden rounded-xl border"
                          style={{ borderColor: "var(--line-strong)" }}
                        >
                          {captchaImage ? (
                            <img src={captchaImage} alt="图形验证码" className="block h-11 w-[132px]" />
                          ) : (
                            <span className="flex h-11 w-[132px] items-center justify-center text-[12.5px] text-ink-3">加载中…</span>
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                  {captchaRequired && isExternalCaptcha && (
                    <div data-captcha={captchaProvider} className="min-h-[65px]">
                      <div ref={captchaBoxRef} />
                    </div>
                  )}
                  {captchaErr && (
                    <div role="alert" className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-[14px] text-danger-text">
                      {captchaErr}
                    </div>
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
                </>
              )}
              {terms.trim() && (
                <p className="text-center text-[12.5px] leading-relaxed text-ink-3">
                  {verify ? "验证即表示同意" : mode === "login" ? "登录即表示同意" : "注册即表示同意"}{" "}
                  <button type="button" onClick={() => setUi({ termsOpen: true })} className="text-accent-text hover:underline">
                    《用户协议》
                  </button>
                </p>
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
