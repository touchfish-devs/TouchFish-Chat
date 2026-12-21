import { useEffect, useState } from "react";
import { api } from "../api/client";
import { cls, fmtDate, fmtMoney, fmtTime, fmtTokens, fmtYuanSigned, topPercent } from "../lib/format";
import { toast, useApp } from "../store";
import { IconChevronRight, IconX } from "./icons";
import { Spinner } from "./ui";

interface BillingData {
  balance: number;
  days: { day: string; amount: number; cost: number; chats: { chatId: string; title: string; amount: number; cost: number }[] }[];
  credits: { at: number; kind: string; amount: number; note: string }[];
  today: { inputTokens: number; outputTokens: number; cacheReadTokens: number; costMicro: number; chargedMicro: number };
}

const KIND_LABELS: Record<string, string> = {
  gift: "注册赠送",
  topup: "充值",
  adjust: "调整",
  refund: "退款",
  payout: "退还余额",
  redeem: "兑换码",
};

function dayLabel(day: string): string {
  const [, m, d] = day.split("-");
  return `${Number(m)}月${Number(d)}日`;
}

export function BillingModal() {
  const open = useApp((s) => s.billingOpen);
  const setUi = useApp((s) => s.setUi);
  const [data, setData] = useState<BillingData | null>(null);
  const [loading, setLoading] = useState(false);
  const [redeemCode, setRedeemCode] = useState("");
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [redeemErr, setRedeemErr] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    api<BillingData>("/api/billing")
      .then(setData)
      .catch((e: any) => toast(e?.message || "加载余额失败", { danger: true }))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!open) return;
    setRedeemCode("");
    setRedeemErr(null);
    load();
  }, [open]);

  const doRedeem = async () => {
    const code = redeemCode.trim();
    if (!code || redeemBusy) return;
    setRedeemBusy(true);
    setRedeemErr(null);
    try {
      const res = await api<{ ok: boolean; amount: number; balance: number }>("/api/redeem", { body: { code } });
      toast(`兑换成功，余额增加 ${fmtMoney(res.amount)}`);
      const u = useApp.getState().user;
      if (u) useApp.getState().setUser({ ...u, balance: res.balance });
      setRedeemCode("");
      load();
    } catch (e: any) {
      setRedeemErr(e?.message || "兑换失败");
    } finally {
      setRedeemBusy(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex" role="presentation">
      <div className="xz-fade absolute inset-0" style={{ background: "var(--scrim)" }} onClick={() => setUi({ billingOpen: false })} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="余额与明细"
        className="xz-pop relative z-10 m-auto max-h-[90dvh] w-[min(38rem,calc(100vw-2rem))] overflow-y-auto scroll-thin rounded-3xl bg-canvas p-5 shadow-pop"
      >
        <div className="flex items-center gap-2">
          <h2 className="text-[18px] font-semibold text-ink">余额与明细</h2>
          <button
            type="button"
            aria-label="关闭"
            title="关闭"
            onClick={() => setUi({ billingOpen: false })}
            className="ml-auto flex size-10 items-center justify-center rounded-lg text-ink-2 hover:bg-wash"
          >
            <IconX size={19} />
          </button>
        </div>

        {loading && !data ? (
          <div className="flex justify-center py-10 text-ink-3"><Spinner size={22} /></div>
        ) : data ? (
          <div className="mt-3 flex flex-col gap-5">
            {/* balance */}
            <div className="rounded-2xl bg-panel px-4 py-3.5">
              <div className="text-[13px] text-ink-3">余额</div>
              <div className={cls("mt-0.5 text-[30px] font-semibold tabular-nums tracking-tight", data.balance <= 0 ? "text-danger" : "text-ink")}>
                {fmtMoney(data.balance)}
              </div>
              <div className="mt-1 text-[13.5px] text-ink-3">
                {data.balance <= 0
                  ? "余额已用完，请联系管理员调整余额后再使用。"
                  : "每次模型调用按实际用量扣费，由管理员设定与调整余额。"}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-[13px] text-ink-2 sm:grid-cols-3">
                <div className="rounded-xl bg-canvas px-3 py-2">
                  <div className="text-ink-3">今日输入 tokens</div>
                  <div className="mt-0.5 text-[15px] font-medium tabular-nums text-ink" title={`${data.today.inputTokens} tokens`}>
                    {fmtTokens(data.today.inputTokens)}
                  </div>
                  <div className="text-[12px] text-ink-3">缓存命中 {fmtTokens(data.today.cacheReadTokens)}（{topPercent(data.today.cacheReadTokens, data.today.inputTokens)}%）</div>
                </div>
                <div className="rounded-xl bg-canvas px-3 py-2">
                  <div className="text-ink-3">今日输出 tokens</div>
                  <div className="mt-0.5 text-[15px] font-medium tabular-nums text-ink" title={`${data.today.outputTokens} tokens`}>
                    {fmtTokens(data.today.outputTokens)}
                  </div>
                </div>
                <div className="rounded-xl bg-canvas px-3 py-2">
                  <div className="text-ink-3">今日扣除 / 成本</div>
                  <div className="mt-0.5 text-[15px] font-medium tabular-nums text-ink">{fmtMoney(data.today.chargedMicro)}</div>
                  <div className="text-[12px] text-ink-3">成本 {fmtMoney(data.today.costMicro)}</div>
                </div>
              </div>
            </div>

            {/* redeem code */}
            <section>
              <h3 className="mb-1.5 text-[14px] font-medium text-ink-2">兑换码</h3>
              <div className="flex gap-2">
                <input
                  aria-label="兑换码"
                  className="xz-input min-w-0 flex-1 font-mono uppercase placeholder:font-sans placeholder:normal-case"
                  placeholder="输入兑换码兑换余额"
                  value={redeemCode}
                  maxLength={40}
                  onChange={(e) => {
                    setRedeemCode(e.target.value);
                    setRedeemErr(null);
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
                  disabled={redeemBusy || !redeemCode.trim()}
                  className="min-h-11 shrink-0 rounded-[10px] bg-accent px-4 text-[15px] text-on-accent hover:bg-accent-hover disabled:opacity-60"
                  onClick={doRedeem}
                >
                  {redeemBusy ? "兑换中…" : "兑换"}
                </button>
              </div>
              {redeemErr && (
                <div role="alert" className="mt-1.5 rounded-xl bg-danger-soft px-3 py-2 text-[13.5px] text-danger-text">
                  {redeemErr}
                </div>
              )}
            </section>

            {/* consumption by day */}
            <section>
              <h3 className="mb-1.5 text-[14px] font-medium text-ink-2">消费明细</h3>
              {data.days.length === 0 ? (
                <p className="px-1 py-2 text-[14px] text-ink-3">暂无消费记录。</p>
              ) : (
                <div className="flex flex-col gap-1">
                  {data.days.map((d) => (
                    <details key={d.day} className="group rounded-2xl bg-panel">
                      <summary className="flex min-h-11 cursor-pointer select-none items-center gap-2 px-3.5 text-[14.5px] text-ink">
                        <IconChevronRight size={15} className="xz-chev shrink-0 text-ink-3 transition-transform" />
                        <span className="flex-1">{dayLabel(d.day)}</span>
                        <span className="tabular-nums text-ink-2">{fmtMoney(d.amount)}</span>
                      </summary>
                      <ul className="border-t px-2 pb-2 pt-1" style={{ borderColor: "var(--line)" }}>
                        {d.chats.map((c) => (
                          <li key={c.chatId || c.title}>
                            <button
                              type="button"
                              onClick={() => {
                                if (!c.chatId) return;
                                setUi({ usageTarget: { chatId: c.chatId, title: c.title } });
                              }}
                              className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2 text-left text-[14px] hover:bg-wash"
                            >
                              <span className="min-w-0 flex-1 truncate text-ink-2">{c.title}</span>
                              <span className="shrink-0 text-[12.5px] text-ink-3">查看用量与 tokens</span>
                              <span className="w-20 shrink-0 text-right tabular-nums text-ink">{fmtMoney(c.amount || c.cost)}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </details>
                  ))}
                </div>
              )}
            </section>

            {/* credits */}
            <section>
              <h3 className="mb-1.5 text-[14px] font-medium text-ink-2">余额记录</h3>
              {data.credits.length === 0 ? (
                <p className="px-1 py-2 text-[14px] text-ink-3">暂无记录。</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {data.credits.map((c, i) => (
                    <li key={i} className="flex items-center gap-2 rounded-xl bg-panel px-3.5 py-2.5 text-[14px]">
                      <span className="min-w-0 flex-1">
                        <span className="text-ink">{KIND_LABELS[c.kind] || c.kind}</span>
                        <span className="ml-2 text-[12.5px] text-ink-3">{fmtDate(c.at)}</span>
                        {c.note && <span className="ml-2 text-[12.5px] text-ink-3">· {c.note}</span>}
                      </span>
                      <span className={cls("shrink-0 font-medium tabular-nums", c.amount < 0 ? "text-danger" : "text-ok")}>
                        {fmtYuanSigned(c.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setUi({ billingOpen: false })}
                className="min-h-11 rounded-[10px] bg-sunken px-5 text-[15px] text-ink hover:bg-selected"
              >
                关闭
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ---------------- per-chat usage ----------------

interface UsageEvent {
  id: number;
  messageId: string;
  modelId: string;
  kind: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheMissTokens: number;
  costMicro: number;
  chargedMicro: number;
  createdAt: number;
}

interface UsageMsgRow {
  messageId: string;
  role: string;
  preview: string;
  createdAt: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheMissTokens: number;
  costMicro: number;
  chargedMicro: number;
  calls: UsageEvent[];
}

interface ChatUsageData {
  chat: { id: string; title: string };
  totals: { input_tokens: number; output_tokens: number; cache_read_tokens: number; cache_write_tokens: number; cache_miss_tokens: number; cost_micro: number; charged_micro: number; calls: number };
  messages: UsageMsgRow[];
}

export function ChatUsageModal() {
  const target = useApp((s) => s.usageTarget);
  const setUi = useApp((s) => s.setUi);
  const [data, setData] = useState<ChatUsageData | null>(null);
  const [loading, setLoading] = useState(false);
  const [openIdx, setOpenIdx] = useState<string | null>(null);
  const brandName = useApp((s) => s.site?.brandName || "TF AI");

  useEffect(() => {
    if (!target) {
      setData(null);
      return;
    }
    setLoading(true);
    setOpenIdx(null);
    api<ChatUsageData>(`/api/chats/${encodeURIComponent(target.chatId)}/usage`)
      .then(setData)
      .catch((e: any) => {
        toast(e?.message || "加载用量失败", { danger: true });
        setUi({ usageTarget: null });
      })
      .finally(() => setLoading(false));
  }, [target?.chatId]);

  if (!target) return null;
  const close = () => setUi({ usageTarget: null });
  const t = data?.totals;

  const tokenCell = (inp: number, out: number, hit: number, miss: number, write: number) => (
    <div className="flex flex-col gap-0.5 text-[13px] leading-snug">
      <span className="text-ink">输入 <b className="tabular-nums font-medium">{inp.toLocaleString()}</b> · 输出 <b className="tabular-nums font-medium">{out.toLocaleString()}</b></span>
      <span className="text-ink-3">
        缓存命中 <span className="tabular-nums text-ok">{hit.toLocaleString()}</span>（{topPercent(hit, inp)}%） · 未命中 <span className="tabular-nums">{miss.toLocaleString()}</span> · 缓存写 <span className="tabular-nums">{write.toLocaleString()}</span>
      </span>
    </div>
  );

  return (
    <div className="fixed inset-0 z-[60] flex" role="presentation">
      <div className="xz-fade absolute inset-0" style={{ background: "var(--scrim)" }} onClick={close} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="会话用量明细"
        className="xz-pop relative z-10 m-auto max-h-[90dvh] w-[min(48rem,calc(100vw-2rem))] overflow-y-auto scroll-thin rounded-3xl bg-canvas p-5 shadow-pop"
      >
        <div className="flex items-center gap-2">
          <h2 className="min-w-0 truncate text-[18px] font-semibold text-ink">
            用量明细{data?.chat?.title ? ` · ${data.chat.title}` : target.title ? ` · ${target.title}` : ""}
          </h2>
          <button type="button" aria-label="关闭" title="关闭" onClick={close} className="ml-auto flex size-10 shrink-0 items-center justify-center rounded-lg text-ink-2 hover:bg-wash">
            <IconX size={19} />
          </button>
        </div>

        {loading && !data ? (
          <div className="flex justify-center py-10 text-ink-3"><Spinner size={22} /></div>
        ) : data && t ? (
          <div className="mt-3 flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-2 rounded-2xl bg-panel p-3.5 text-[13.5px] sm:grid-cols-4">
              <div className="rounded-xl bg-canvas px-3 py-2">
                <div className="text-ink-3">输入 tokens 合计</div>
                <div className="mt-0.5 text-[17px] font-semibold tabular-nums text-ink">{t.input_tokens.toLocaleString()}</div>
                <div className="text-[12px] text-ink-3">命中 {t.cache_read_tokens.toLocaleString()}（{topPercent(t.cache_read_tokens, t.input_tokens)}%）</div>
              </div>
              <div className="rounded-xl bg-canvas px-3 py-2">
                <div className="text-ink-3">未命中 / 缓存写</div>
                <div className="mt-0.5 text-[17px] font-semibold tabular-nums text-ink">{(t.input_tokens - t.cache_read_tokens).toLocaleString()}</div>
                <div className="text-[12px] text-ink-3">未命中 {t.cache_miss_tokens.toLocaleString()} · 缓存写 {t.cache_write_tokens.toLocaleString()}</div>
              </div>
              <div className="rounded-xl bg-canvas px-3 py-2">
                <div className="text-ink-3">输出 tokens 合计</div>
                <div className="mt-0.5 text-[17px] font-semibold tabular-nums text-ink">{t.output_tokens.toLocaleString()}</div>
                <div className="text-[12px] text-ink-3">调用 {t.calls} 次</div>
              </div>
              <div className="rounded-xl bg-canvas px-3 py-2">
                <div className="text-ink-3">费用 / 已扣</div>
                <div className="mt-0.5 text-[17px] font-semibold tabular-nums text-ink">{fmtMoney(t.charged_micro)}</div>
                <div className="text-[12px] text-ink-3">成本 {fmtMoney(t.cost_micro)}</div>
              </div>
            </div>

            <section>
              <h3 className="mb-1.5 text-[14px] font-medium text-ink-2">每条回答的消耗</h3>
              {data.messages.length === 0 ? (
                <p className="px-1 py-2 text-[14px] text-ink-3">这个对话还没有用量记录。</p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {data.messages.map((m) => {
                    const openRow = openIdx === m.messageId;
                    return (
                      <li key={m.messageId} className="rounded-2xl bg-panel">
                        <button
                          type="button"
                          onClick={() => setOpenIdx(openRow ? null : m.messageId)}
                          className="flex w-full items-start gap-2 px-3.5 py-2.5 text-left"
                        >
                          <IconChevronRight size={15} className={cls("mt-1 shrink-0 text-ink-3 transition-transform", openRow && "rotate-90")} />
                          <span className="min-w-0 flex-1">
                            <span className="block text-[12.5px] text-ink-3">
                              {m.role === "assistant" ? brandName : "你"} · {fmtDate(m.createdAt)} {fmtTime(m.createdAt)} · {m.calls.length} 次调用
                            </span>
                            <span className="mt-0.5 block truncate text-[14px] text-ink">{m.preview || "（无文本内容）"}</span>
                            <span className="mt-1 block">{tokenCell(m.inputTokens, m.outputTokens, m.cacheReadTokens, m.cacheMissTokens, m.cacheWriteTokens)}</span>
                          </span>
                          <span className="shrink-0 text-right text-[14px] font-medium tabular-nums text-ink">
                            {fmtMoney(m.chargedMicro || m.costMicro)}
                            <span className="block text-[12px] font-normal text-ink-3">成本 {fmtMoney(m.costMicro)}</span>
                          </span>
                        </button>
                        {openRow && (
                          <div className="overflow-x-auto border-t px-3.5 py-2" style={{ borderColor: "var(--line)" }}>
                            <table className="xz-table text-[13px]">
                              <thead>
                                <tr>
                                  <th>调用</th><th>模型</th><th>输入</th><th>缓存命中</th><th>未命中</th><th>缓存写</th><th>输出</th><th>成本</th><th>扣除</th>
                                </tr>
                              </thead>
                              <tbody>
                                {m.calls.map((c, i) => (
                                  <tr key={c.id}>
                                    <td>{i + 1}</td>
                                    <td className="font-mono text-[12px]">{c.modelId}</td>
                                    <td className="tabular-nums">{c.inputTokens.toLocaleString()}</td>
                                    <td className="tabular-nums text-ok">{c.cacheReadTokens.toLocaleString()}</td>
                                    <td className="tabular-nums">{c.cacheMissTokens.toLocaleString()}</td>
                                    <td className="tabular-nums">{c.cacheWriteTokens.toLocaleString()}</td>
                                    <td className="tabular-nums">{c.outputTokens.toLocaleString()}</td>
                                    <td className="tabular-nums">{fmtMoney(c.costMicro)}</td>
                                    <td className="tabular-nums">{fmtMoney(c.chargedMicro)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        ) : null}
      </div>
    </div>
  );
}
