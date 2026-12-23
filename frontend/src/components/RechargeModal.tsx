import { useEffect, useState } from "react";
import { api } from "../api/client";
import { fmtMoney } from "../lib/format";
import { toast, useApp } from "../store";
import { MarkdownHtml } from "./AssistantBlocks";
import { IconX } from "./icons";

export function RechargeModal() {
  const open = useApp((s) => s.rechargeOpen);
  const setUi = useApp((s) => s.setUi);
  const recharge = useApp((s) => s.site?.recharge);
  const user = useApp((s) => s.user);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCode("");
      setError(null);
    }
  }, [open]);

  if (!open || !recharge?.enabled) return null;

  const doRedeem = async () => {
    const c = code.trim();
    if (!c || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ ok: boolean; amount: number; balance: number }>("/api/redeem", { body: { code: c } });
      toast(`兑换成功，余额增加 ${fmtMoney(res.amount)}`);
      const u = useApp.getState().user;
      if (u) useApp.getState().setUser({ ...u, balance: res.balance });
      setCode("");
    } catch (e: any) {
      setError(e?.message || "兑换失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex" role="presentation">
      <div className="xz-fade absolute inset-0" style={{ background: "var(--scrim)" }} onClick={() => setUi({ rechargeOpen: false })} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="充值"
        className="xz-pop relative z-10 m-auto max-h-[90dvh] w-[min(32rem,calc(100vw-2rem))] overflow-y-auto scroll-thin rounded-3xl bg-canvas p-5 shadow-pop"
      >
        <div className="flex items-center gap-2">
          <h2 className="text-[18px] font-semibold text-ink">充值</h2>
          <button
            type="button"
            aria-label="关闭"
            title="关闭"
            onClick={() => setUi({ rechargeOpen: false })}
            className="ml-auto flex size-10 items-center justify-center rounded-lg text-ink-2 hover:bg-wash"
          >
            <IconX size={19} />
          </button>
        </div>

        <div className="mt-2 rounded-2xl bg-panel px-4 py-3">
          <div className="text-[13px] text-ink-3">当前余额</div>
          <div className="mt-0.5 text-[24px] font-semibold tabular-nums tracking-tight text-ink">{fmtMoney(user?.balance || 0)}</div>
        </div>

        {recharge.note.trim() && (
          <div className="mt-4 text-[14.5px] leading-relaxed text-ink" data-testid="recharge-note">
            <MarkdownHtml text={recharge.note} />
          </div>
        )}

        <section className="mt-4">
          <h3 className="mb-1.5 text-[14px] font-medium text-ink-2">兑换码</h3>
          <div className="flex gap-2">
            <input
              aria-label="兑换码"
              className="xz-input min-w-0 flex-1 font-mono uppercase placeholder:font-sans placeholder:normal-case"
              placeholder="输入兑换码"
              value={code}
              maxLength={40}
              onChange={(e) => {
                setCode(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  doRedeem();
                }
              }}
            />
            <button
              type="button"
              disabled={busy || !code.trim()}
              className="min-h-11 shrink-0 rounded-[10px] bg-accent px-4 text-[15px] text-on-accent hover:bg-accent-hover disabled:opacity-60"
              onClick={doRedeem}
            >
              {busy ? "兑换中…" : "兑换"}
            </button>
          </div>
          {error && (
            <div role="alert" className="mt-1.5 rounded-xl bg-danger-soft px-3 py-2 text-[13.5px] text-danger-text">
              {error}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
