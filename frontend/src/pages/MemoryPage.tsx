import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import { ConfirmDialog, CheckCircle, Dialog, PopMenu, Spinner } from "../components/ui";
import { MarkdownHtml } from "../components/AssistantBlocks";
import {
  IconArrowLeft, IconCards, IconChevronLeft, IconChevronRight, IconEdit, IconMore, IconPlus, IconTrash, IconX,
} from "../components/icons";
import { cls, fmtDate } from "../lib/format";
import { chatPath, navigate } from "../lib/router";
import { toast, useApp } from "../store";
import type { Tag } from "../types";

export interface CardData {
  id: string;
  noteId?: string | null;
  highlightId?: string | null;
  prompt: { kind: "blanks" | "question" | "source" | string; text?: string; blanks?: number[][]; question?: string };
  back: string;
  asked?: string;
  origin?: any;
  author?: string;
  tier: number;
  reviews: number;
  mastered: boolean;
  left: boolean;
  dueDay: string;
  tags: string[];
  decks: string[];
  rev: number;
  createdAt: number;
  intervals?: { grade: number; days: number | null; mastered: boolean }[];
  highlight?: { chatId: string; messageId: string; text: string; note?: string };
  note?: { id: string; title: string };
}

interface Deck {
  id: string;
  title: string;
  tags: string[];
  due: number;
  count: number;
}

const GRADE_LABELS: Record<number, string> = { 1: "忘了", 2: "模糊", 3: "记得", 4: "很熟" };

function dueCaption(days: number | null | undefined, mastered?: boolean): string {
  if (mastered) return "已掌握";
  if (days == null) return "";
  if (days <= 1) return "明天";
  if (days === 2) return "后天";
  return `${days} 天后`;
}

export function promptFrontText(card: CardData): string {
  const p: any = card.prompt || {};
  if (p.kind === "blanks") return p.text || "";
  if (p.kind === "question") return p.question || "";
  return card.highlight?.text || "";
}

export function sourceLabelOf(card: CardData): string {
  if (card.note) return `出自笔记《${card.note.title}》`;
  if (card.highlight) return "出自对话划线";
  if (card.author === "ai") return `${useApp.getState().site?.brandName || "TF AI"}制作`;
  if (card.author === "student") return "你改的";
  return "记忆卡片";
}

export function CardPrompt({
  card,
  revealed,
  onReveal,
  showAll,
}: {
  card: CardData;
  revealed?: Set<number>;
  onReveal?: (i: number) => void;
  showAll?: boolean;
}) {
  const p: any = card.prompt || { kind: "source" };
  if (p.kind === "blanks" && p.text != null) {
    const text = p.text;
    const blanks = p.blanks || [];
    const segs: React.ReactNode[] = [];
    let pos = 0;
    blanks.forEach((b, i) => {
      if (b[0] > pos) segs.push(<span key={`t${i}`}>{text.slice(pos, b[0])}</span>);
      const ans = text.slice(b[0], b[1]);
      const open = showAll || (revealed && revealed.has(i));
      segs.push(
        <span
          key={`b${i}`}
          className={cls(open ? "cloze-shown" : "cloze review-cloze", "inline-block text-center align-baseline")}
          style={!open ? { minWidth: `${Math.min(Math.max(ans.length, 2), 12)}ch` } : undefined}
          onClick={(e) => {
            if (!open && onReveal) {
              e.stopPropagation();
              onReveal(i);
            }
          }}
        >
          {open ? ans : " "}
        </span>
      );
      pos = b[1];
    });
    if (pos < text.length) segs.push(<span key="tail">{text.slice(pos)}</span>);
    return <span className="whitespace-pre-wrap">{segs}</span>;
  }
  if (p.kind === "question") {
    return <span className="whitespace-pre-wrap">{p.question || ""}</span>;
  }
  const text = card.highlight?.text || p.text || "";
  return <MarkdownHtml text={text} />;
}

function CardBackBody({ card }: { card: CardData }) {
  const p: any = card.prompt || {};
  return (
    <div className="flex flex-col gap-2">
      {card.back && <div className="whitespace-pre-wrap">{card.back}</div>}
      {p.kind === "blanks" && p.text != null && (
        <div className="text-[.92em] text-ink-2">
          {!card.back && <CardPrompt card={card} showAll />}
        </div>
      )}
      {p.kind === "question" && !card.back && card.highlight?.text && (
        <div className="text-[.92em] text-ink-2"><MarkdownHtml text={card.highlight.text} /></div>
      )}
      {card.highlight?.note && <div className="mcard-note">{card.highlight.note}</div>}
    </div>
  );
}

export function MCard({
  card,
  flipped,
  revealed,
  onReveal,
  held,
  width,
  onClick,
  face,
}: {
  card: CardData;
  flipped?: boolean;
  revealed?: Set<number>;
  onReveal?: (i: number) => void;
  held?: boolean;
  width?: number;
  onClick?: () => void;
  face?: "front" | "back";
}) {
  const tierCls = card.mastered ? "t4" : `t${Math.min(3, Math.max(1, card.tier + 1))}`;
  const style = (width ? ({ ["--w" as any]: width + "px" } as any) : undefined) as React.CSSProperties | undefined;
  const due = card.left ? "已移出" : card.mastered ? "已掌握" : card.dueDay ? `${card.dueDay} 复习` : "";
  return (
    <article
      className={cls("mcard", tierCls, held && "held", flipped && "flipped", !held && "w-full")}
      style={style}
      onClick={onClick}
      tabIndex={held ? 0 : undefined}
    >
      <div className="mcard-cast" />
      <div className="mcard-inner">
        <div className="mcard-turn" data-facing={face || (flipped ? "back" : "front")}>
          <div className="mcard-face mcard-front">
            <div className="mcard-src">{sourceLabelOf(card)}</div>
            <div className="mcard-text text-[1.12em] leading-relaxed">
              <CardPrompt card={card} revealed={revealed} onReveal={onReveal} />
            </div>
            <div className="mcard-foot">
              <span>{due}</span>
              {card.reviews > 0 && <span>{card.reviews} 次复习</span>}
            </div>
          </div>
          <div className="mcard-face mcard-back">
            <div className="mcard-src">{sourceLabelOf(card)}</div>
            <div className="mcard-text text-[1.02em] leading-relaxed">
              <CardBackBody card={card} />
            </div>
            <div className="mcard-foot">
              <span>{card.tags.length ? `${card.tags.length} 个标签` : ""}</span>
              <span>{due}</span>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Daily review page
// ---------------------------------------------------------------------------

export function MemoryReviewPage({ deckParam }: { deckParam?: string }) {
  const loadMemorySummary = useApp((s) => s.loadMemorySummary);
  const memoryTags = useApp((s) => s.memory.tags || []);
  const brandName = useApp((s) => s.site?.brandName || "TF AI");
  const [queue, setQueue] = useState<CardData[]>([]);
  const [idx, setIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [revealed, setRevealed] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(true);
  const [tomorrow, setTomorrow] = useState(0);
  const [graded, setGraded] = useState(0);
  const [again, setAgain] = useState<Record<string, number>>({});
  const [deck, setDeck] = useState<string>(deckParam || "");
  const [tag, setTag] = useState<string>("");
  const [shuffle, setShuffle] = useState(false);
  const [decks, setDecks] = useState<Deck[]>([]);
  const [day, setDay] = useState("");
  const [hint, setHint] = useState(false);
  const [busy, setBusy] = useState(false);
  const undoRef = useRef<null | (() => void)>(null);

  const load = useCallback(async (opts?: { keepProgress?: boolean }) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (deck) params.set("deck", deck);
      if (tag) params.set("tag", tag);
      if (shuffle) params.set("shuffle", "1");
      const data = await api<{ day: string; cards: CardData[]; tomorrow: number }>(`/api/review/today?${params.toString()}`);
      setQueue(data.cards || []);
      setDay(data.day);
      setTomorrow(data.tomorrow || 0);
      setIdx(0);
      setFlipped(false);
      setRevealed(new Set());
      setHint(false);
    } catch (e: any) {
      toast(e?.message || "加载失败", { danger: true });
    } finally {
      setLoading(false);
    }
  }, [deck, tag, shuffle]);

  useEffect(() => {
    api<Deck[]>("/api/decks").then(setDecks).catch(() => {});
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const current = queue[idx];

  const grade = useCallback(
    async (g: number) => {
      if (!current || busy) return;
      setBusy(true);
      try {
        const res = await api<any>("/api/review/grade", { body: { cardId: current.id, grade: g, day } });
        if (res.stale) {
          toast(res.stale);
        } else {
          const label = GRADE_LABELS[g];
          const mastered = !!res.mastered;
          const days = res.days;
          const msg = mastered ? `${label} · 已掌握，不再复习` : `${label} · ${dueCaption(days)}复习`;
          toast(msg, {
            action: {
              label: "撤销",
              onClick: async () => {
                try {
                  const card2 = await api<any>("/api/review/undo", { body: { reviewId: res.reviewId } });
                  setQueue((q) => q.map((c, i) => (i === idx ? { ...card2, intervals: current.intervals } : c)));
                  setFlipped(false);
                  setRevealed(new Set());
                  setIdx((i) => (i === idx ? i : i));
                } catch (e: any) {
                  toast("撤销失败：" + (e?.message || e), { danger: true });
                }
              },
            },
            ms: 4500,
          });
          if (g === 1 && (again[current.id] || 0) < 2) {
            setAgain((a) => ({ ...a, [current.id]: (a[current.id] || 0) + 1 }));
            setQueue((q) => [...q, current]);
          }
        }
        setGraded((n) => n + 1);
        setIdx((i) => i + 1);
        setFlipped(false);
        setRevealed(new Set());
        setHint(false);
        loadMemorySummary().catch(() => {});
      } catch (e: any) {
        toast(e?.message || "提交失败", { danger: true });
      } finally {
        setBusy(false);
      }
    },
    [current, busy, day, idx, again, loadMemorySummary]
  );

  const skip = async () => {
    if (!current || busy) return;
    try {
      await api("/api/review/skip", { body: { cardId: current.id } });
      toast("已跳过，明天再复习");
      setIdx((i) => i + 1);
      setFlipped(false);
      setRevealed(new Set());
    } catch (e: any) {
      toast(e?.message || "跳过失败", { danger: true });
    }
  };

  // keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (!current) return;
      if (e.key === " " || e.key === "Spacebar") {
        e.preventDefault();
        setFlipped((v) => !v);
      } else if (flipped && ["1", "2", "3", "4"].includes(e.key)) {
        e.preventDefault();
        grade(Number(e.key));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, flipped, grade]);

  const done = !loading && (!queue.length || idx >= queue.length);
  const scopes = (
    <div aria-label="复习范围和顺序" className="flex flex-wrap items-center gap-1.5">
      <button type="button" className="xz-chip" aria-pressed={!deck && !tag && !shuffle} onClick={() => { setDeck(""); setTag(""); setShuffle(false); }}>
        全部
      </button>
      <button type="button" className="xz-chip" aria-pressed={shuffle} onClick={() => setShuffle((v) => !v)}>
        乱序
      </button>
      {decks.map((d) => (
        <button key={d.id} type="button" className="xz-chip" aria-pressed={deck === d.id} onClick={() => { setDeck(deck === d.id ? "" : d.id); setTag(""); }}>
          卡组「{d.title}」{d.due ? ` · ${d.due}` : ""}
        </button>
      ))}
      {memoryTags.map((t: Tag) => (
        <button key={t.id} type="button" className="xz-chip" aria-pressed={tag === t.id} onClick={() => { setTag(tag === t.id ? "" : t.id); setDeck(""); }}>
          {t.title}
        </button>
      ))}
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 px-4 sm:px-6 md:h-[60px]">
        <button type="button" onClick={() => navigate("/")} title="返回对话" aria-label="返回对话" className="flex size-10 items-center justify-center rounded-lg text-ink-2 hover:bg-sunken md:hidden">
          <IconArrowLeft size={19} />
        </button>
        <h1 className="text-[16px] font-semibold text-ink">记忆空间</h1>
        <button
          type="button"
          onClick={() => navigate("/memory/cards")}
          className="ml-auto inline-flex min-h-10 items-center gap-1.5 rounded-[10px] bg-sunken px-3.5 text-[14.5px] text-ink hover:bg-selected"
        >
          <IconCards size={16} /> 全部卡片
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        <div className="mx-auto flex min-h-full w-full max-w-[42rem] flex-col px-4 pb-10 sm:px-6">
          <div className="mb-3">{scopes}</div>
          {loading ? (
            <div className="flex flex-1 items-center justify-center py-16 text-ink-3"><Spinner size={24} /></div>
          ) : done ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 py-12 text-center">
              <IconCards size={40} className="text-ink-4" />
              <h2 className="text-[20px] font-semibold text-ink">{graded > 0 ? "今天的复习做完了" : queue.length === 0 && graded === 0 ? "今日无待复习卡片" : "今天的复习做完了"}</h2>
              <p className="text-[14px] text-ink-3">
                今天复习了 {graded} 张{tomorrow > 0 ? ` · 明天有 ${tomorrow} 张。` : queue.length === 0 && graded === 0 ? "新卡片从第二天开始复习。" : ""}
              </p>
              <div className="mt-2 flex flex-wrap justify-center gap-2">
                <button type="button" className="min-h-11 rounded-[10px] bg-sunken px-4 text-[15px] text-ink hover:bg-selected" onClick={() => navigate("/notebook")}>
                  去笔记本
                </button>
                <button type="button" className="min-h-11 rounded-[10px] bg-accent px-4 text-[15px] text-on-accent hover:bg-accent-hover" onClick={() => navigate("/memory/cards")}>
                  全部卡片
                </button>
              </div>
            </div>
          ) : current ? (
            <div className="flex flex-1 flex-col items-center">
              <div className="mb-3 flex w-full items-center justify-between text-[13.5px] text-ink-3">
                <span className="tabular-nums">第 {idx + 1} / {queue.length} 张</span>
                <button type="button" title="明天再复习" onClick={skip} className="rounded-lg px-2.5 py-1 hover:bg-wash">
                  跳过
                </button>
              </div>
              <div className="review-deck w-full max-w-[24rem]" style={{ paddingTop: 10 }}>
                <div className="xz-review-layer" style={{ transform: "translateY(10px) scale(.965)" }} aria-hidden="true" />
                <div className="xz-review-layer" style={{ transform: "translateY(20px) scale(.93)" }} aria-hidden="true" />
                <div className="relative">
                  <MCard
                    key={current.id}
                    card={current}
                    held
                    flipped={flipped}
                    revealed={revealed}
                    onReveal={(i) => setRevealed((prev) => new Set(prev).add(i))}
                    width={260}
                    onClick={() => setFlipped((v) => !v)}
                  />
                </div>
              </div>

              {!flipped ? (
                <div className="mcard-actions mt-5 flex items-center gap-1">
                  <button
                    type="button"
                    className="min-h-11 rounded-full px-3.5 text-[14.5px] text-ink-2 hover:bg-wash"
                    onClick={() => setHint((v) => !v)}
                  >
                    更多提示
                  </button>
                  <button
                    type="button"
                    className="min-h-11 rounded-full bg-accent px-5 text-[15px] font-medium text-on-accent hover:bg-accent-hover"
                    onClick={() => setFlipped(true)}
                  >
                    看答案 <kbd className="ml-1 rounded bg-on-accent/20 px-1.5 py-0.5 text-[11px]">空格</kbd>
                  </button>
                </div>
              ) : (
                <>
                  {hint && (
                    <div className="mt-3 w-full max-w-[24rem] rounded-xl bg-panel px-3.5 py-2 text-[13.5px] text-ink-2">
                      提示：{current.prompt?.kind === "question" ? "先自己说出答案，再翻回来看评分。" : current.back ? `答案的第一个字是「${current.back.trim().slice(0, 1)}」` : "回想划线原文里的关键句。"}
                    </div>
                  )}
                  <div className="mcard-actions mt-5 flex flex-wrap items-center justify-center gap-0.5">
                    {current.highlight?.chatId && (
                      <button
                        type="button"
                        className="min-h-11 rounded-full px-3 text-[14px] text-ink-2 hover:bg-wash"
                        onClick={() => navigate(chatPath(current.highlight!.chatId))}
                      >
                        回到原文
                      </button>
                    )}
                    <button
                      type="button"
                      className="min-h-11 rounded-full px-3 text-[14px] text-ink-2 hover:bg-wash"
                      onClick={() => useApp.getState().injectComposer("card", { front: promptFrontText(current), back: current.back || current.highlight?.text || "" })}
                    >
                      {`引用本卡问${brandName}`}
                    </button>
                  </div>
                  <div role="group" aria-label="回忆程度" className="mt-3 grid w-full max-w-[26rem] grid-cols-4 gap-2">
                    {[1, 2, 3, 4].map((g) => {
                      const iv = (current.intervals || []).find((x) => x.grade === g);
                      return (
                        <button
                          key={g}
                          type="button"
                          disabled={busy}
                          onClick={(e) => {
                            e.stopPropagation();
                            grade(g);
                          }}
                          className={cls(
                            "flex min-h-[62px] flex-col items-center justify-center gap-0.5 rounded-2xl px-2 text-[15px] font-medium shadow-sm transition-transform hover:-translate-y-px disabled:opacity-60",
                            g === 1 ? "bg-danger-soft text-danger-text" : g === 4 ? "bg-ok-soft text-ok-text" : "bg-panel text-ink"
                          )}
                        >
                          <span>{g} {GRADE_LABELS[g]}</span>
                          <span className="text-[12px] font-normal opacity-75">
                            {iv ? dueCaption(iv.days, iv.mastered) : ""}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// All cards page
// ---------------------------------------------------------------------------

export function AllCardsPage({ deckParam }: { deckParam?: string }) {
  const memoryTags = useApp((s) => s.memory.tags || []);
  const brandName = useApp((s) => s.site?.brandName || "TF AI");
  const [cards, setCards] = useState<CardData[]>([]);
  const [decks, setDecks] = useState<Deck[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [state, setState] = useState<"all" | "memory" | "mastered" | "left">("all");
  const [author, setAuthor] = useState<"" | "auto" | "ai" | "student">("");
  const [deck, setDeck] = useState(deckParam || "");
  const [tag, setTag] = useState("");
  const [modalCard, setModalCard] = useState<CardData | null>(null);
  const [editingCard, setEditingCard] = useState<CardData | null>(null);
  const [deckEditor, setDeckEditor] = useState<{ open: boolean; deck?: Deck } | null>(null);
  const [deletingDeck, setDeletingDeck] = useState<Deck | null>(null);
  const [tick, setTick] = useState(0);

  const reload = () => setTick((t) => t + 1);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const params = new URLSearchParams();
    params.set("state", state);
    if (author) params.set("author", author);
    if (query.trim()) params.set("query", query.trim());
    if (deck) params.set("deck", deck);
    if (tag) params.set("tag", tag);
    Promise.all([api<CardData[]>(`/api/cards?${params.toString()}`), api<Deck[]>("/api/decks")])
      .then(([cs, ds]) => {
        if (cancelled) return;
        setCards(cs || []);
        setDecks(ds || []);
      })
      .catch((e: any) => toast(e?.message || "加载失败", { danger: true }))
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tick, state, author, query, deck, tag]);

  const tagTitle = (id: string) => memoryTags.find((t: Tag) => t.id === id)?.title || id;
  const curDeck = decks.find((d) => d.id === deck);

  const refreshAll = () => {
    reload();
    useApp.getState().loadMemorySummary().catch(() => {});
  };

  const doDeleteDeck = async () => {
    if (!deletingDeck) return;
    const target = deletingDeck;
    setDeletingDeck(null);
    try {
      await api(`/api/decks/${target.id}`, { method: "DELETE" });
      if (deck === target.id) setDeck("");
      toast("已删除卡组");
      refreshAll();
    } catch (e: any) {
      toast(e?.message || "删除失败", { danger: true });
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 px-4 sm:px-6 md:h-[60px]">
        <button type="button" onClick={() => navigate("/memory")} className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-[14px] text-ink-2 hover:bg-sunken">
          <IconArrowLeft size={16} /> 返回今日复习
        </button>
        <h1 className="ml-1 text-[16px] font-semibold text-ink">全部卡片</h1>
        <button
          type="button"
          onClick={() => setDeckEditor({ open: true })}
          className="ml-auto inline-flex min-h-10 items-center gap-1.5 rounded-[10px] bg-sunken px-3.5 text-[14.5px] text-ink hover:bg-selected"
        >
          <IconPlus size={15} /> 新建卡组
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        <div className="mx-auto w-full max-w-[54rem] px-4 pb-16 sm:px-6">
          {/* deck chips */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" className="xz-chip" aria-pressed={!deck} onClick={() => { setDeck(""); }}>
              全部卡组
            </button>
            {decks.map((d) => (
              <button key={d.id} type="button" className="xz-chip" aria-pressed={deck === d.id} onClick={() => setDeck(deck === d.id ? "" : d.id)}>
                {d.title} · {d.count}
              </button>
            ))}
          </div>

          {curDeck && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-2xl bg-panel px-3 py-2 text-[13.5px]">
              <span className="font-medium text-ink">卡组「{curDeck.title}」</span>
              <span className="text-ink-3">{curDeck.count} 张 · 今日待复习 {curDeck.due}</span>
              <button type="button" className="ml-auto min-h-8 rounded-lg bg-accent px-2.5 text-[13px] text-on-accent" onClick={() => navigate(`/memory?deck=${encodeURIComponent(curDeck.id)}`)}>
                复习卡组 · {curDeck.count}
              </button>
              <button type="button" className="min-h-8 rounded-lg px-2.5 text-[13px] text-ink-2 hover:bg-wash" onClick={() => setDeckEditor({ open: true, deck: curDeck })}>
                编辑
              </button>
              <button type="button" className="min-h-8 rounded-lg px-2.5 text-[13px] text-danger hover:bg-wash" onClick={() => setDeletingDeck(curDeck)}>
                删除
              </button>
            </div>
          )}

          {/* filters */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索卡片的正面、背面和划线" aria-label="搜索卡片" className="xz-input min-h-10 max-w-[18rem] flex-1 py-1.5 text-[14px]" />
            <div className="xz-seg">
              {(
                [
                  ["all", "全部"],
                  ["memory", "记忆中"],
                  ["mastered", "已掌握"],
                  ["left", "已移出"],
                ] as const
              ).map(([v, label]) => (
                <button key={v} type="button" aria-pressed={state === v} onClick={() => setState(v)}>
                  {label}
                </button>
              ))}
            </div>
            <div className="xz-seg">
              {(
                [
                  ["", "全部来源"],
                  ["auto", "自动生成"],
                  ["ai", `${brandName}制作`],
                  ["student", "我改的"],
                ] as const
              ).map(([v, label]) => (
                <button key={v} type="button" aria-pressed={author === v} onClick={() => setAuthor(v as any)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          {memoryTags.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {memoryTags.map((t: Tag) => (
                <button key={t.id} type="button" className="xz-chip" aria-pressed={tag === t.id} onClick={() => setTag(tag === t.id ? "" : t.id)}>
                  {t.title}
                </button>
              ))}
            </div>
          )}

          {loading ? (
            <div className="flex justify-center py-16 text-ink-3"><Spinner size={24} /></div>
          ) : cards.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-16 text-center">
              <IconCards size={38} className="text-ink-4" />
              <p className="max-w-[28rem] text-[14.5px] leading-relaxed text-ink-3">
                {state === "left"
                  ? "没有已移出的卡片。"
                  : curDeck
                  ? "卡组暂无卡片。点「编辑」按标签添加，或打开一张卡，在「卡组」中添加。"
                  : `暂无卡片。点击对话中的划线，选择「加入记忆」，或请${brandName}根据对话内容制作卡片。`}
              </p>
              <button type="button" className="mt-1 min-h-10 rounded-[10px] bg-sunken px-4 text-[14.5px] text-ink hover:bg-selected" onClick={() => navigate("/notebook")}>
                去笔记本
              </button>
            </div>
          ) : (
            <div className="mcard-shelf mt-5">
              {cards.map((c) => (
                <div key={c.id} className="flex flex-col gap-1.5">
                  <MCard card={c} onClick={() => setModalCard(c)} />
                  <div className="flex flex-wrap justify-center gap-1 text-[12px] text-ink-3">
                    {c.tags.slice(0, 3).map((t) => (
                      <span key={t} className="rounded-full bg-panel px-2 py-0.5">{tagTitle(t)}</span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {modalCard && (
        <CardModal
          card={modalCard}
          decks={decks}
          tags={memoryTags}
          onClose={() => setModalCard(null)}
          onChanged={(c) => {
            setModalCard(c);
            refreshAll();
          }}
          onEdit={(c) => setEditingCard(c)}
        />
      )}

      {editingCard && (
        <CardEditor
          card={editingCard}
          onClose={() => setEditingCard(null)}
          onSaved={(c) => {
            setEditingCard(null);
            if (modalCard && modalCard.id === c.id) setModalCard(c);
            refreshAll();
          }}
        />
      )}

      {deckEditor?.open && (
        <DeckEditorDialog
          deck={deckEditor.deck}
          tags={memoryTags}
          onClose={() => setDeckEditor(null)}
          onSaved={() => {
            setDeckEditor(null);
            refreshAll();
          }}
        />
      )}

      <ConfirmDialog
        open={!!deletingDeck}
        title={`删除卡组「${deletingDeck?.title || ""}」？`}
        message="卡片保留在记忆空间，卡组会被删除。"
        confirmText="删除"
        danger
        onCancel={() => setDeletingDeck(null)}
        onConfirm={doDeleteDeck}
      />
    </div>
  );
}

function CardModal({
  card,
  decks,
  tags,
  onClose,
  onChanged,
  onEdit,
}: {
  card: CardData;
  decks: Deck[];
  tags: Tag[];
  onClose: () => void;
  onChanged: (c: CardData) => void;
  onEdit: (c: CardData) => void;
}) {
  const [flipped, setFlipped] = useState(false);
  const [revealed, setRevealed] = useState<Set<number>>(new Set());
  const [menuOpen, setMenuOpen] = useState(false);
  const injectComposer = useApp((s) => s.injectComposer);
  const brandName = useApp((s) => s.site?.brandName || "TF AI");
  const cmodalBrand = brandName;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const patch = async (body: any) => {
    try {
      const updated = await api<CardData>(`/api/cards/${card.id}`, { method: "PATCH", body });
      onChanged(updated);
      return updated;
    } catch (e: any) {
      toast(e?.message || "保存失败", { danger: true });
      return null;
    }
  };

  const reference = () => {
    injectComposer("card", { front: promptFrontText(card), back: card.back || card.highlight?.text || "" });
    onClose();
    navigate("/");
  };

  return (
    <div className="fixed inset-0 z-50 flex" role="presentation">
      <div className="xz-fade absolute inset-0" style={{ background: "var(--scrim)" }} onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label="卡片" className="relative z-10 flex h-dvh w-full flex-col bg-canvas xz-pop sm:m-auto sm:h-[calc(100dvh-3rem)] sm:w-[min(46rem,calc(100%-3rem))] sm:rounded-3xl sm:shadow-pop">
        <div className="flex h-12 shrink-0 items-center justify-between px-3 pt-[var(--safe-top)]">
          <span className="pl-1 text-[13.5px] text-ink-3">{sourceLabelOf(card)}</span>
          <button type="button" aria-label="关闭" title="关闭" onClick={onClose} className="flex size-10 items-center justify-center rounded-lg text-ink-2 hover:bg-wash">
            <IconX size={19} />
          </button>
        </div>
        <div className="mcard-stage">
          <MCard
            card={card}
            held
            flipped={flipped}
            revealed={revealed}
            onReveal={(i) => setRevealed((prev) => new Set(prev).add(i))}
            width={260}
            onClick={() => setFlipped((v) => !v)}
          />
          <div className="mcard-actions flex flex-wrap items-center justify-center gap-0.5">
            <button type="button" className="min-h-11 rounded-full px-3.5 text-[14.5px] font-medium text-ink hover:bg-wash" onClick={() => setFlipped((v) => !v)}>
              {flipped ? "看正面" : "看答案"}
            </button>
            <button type="button" className="min-h-11 rounded-full px-3 text-[14px] text-ink-2 hover:bg-wash" onClick={() => onEdit(card)}>
              改卡
            </button>
            {card.highlight?.chatId && (
              <button type="button" className="min-h-11 rounded-full px-3 text-[14px] text-ink-2 hover:bg-wash" onClick={() => { onClose(); navigate(chatPath(card.highlight!.chatId)); }}>
                回到原文
              </button>
            )}
            <PopMenu
              side="top"
              align="center"
              menuLabel="卡片的标签"
              button={
                <button type="button" className="min-h-11 rounded-full px-3 text-[14px] text-ink-2 hover:bg-wash">
                  {card.tags.length ? card.tags.map((t) => tags.find((x) => x.id === t)?.title || "标签").join("、") : "标签"}
                </button>
              }
            >
              <div className="max-h-60 overflow-y-auto scroll-thin">
                {tags.map((t) => {
                  const has = card.tags.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      data-keep-open=""
                      className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[14px] text-ink hover:bg-wash"
                      onClick={() => patch({ tags: has ? card.tags.filter((x) => x !== t.id) : [...card.tags, t.id] })}
                    >
                      <CheckCircle checked={has} size={16} /> {t.title}
                    </button>
                  );
                })}
                {tags.length === 0 && <div className="px-2.5 py-2 text-[13px] text-ink-3">暂无标签</div>}
              </div>
            </PopMenu>
            <PopMenu
              side="top"
              align="center"
              menuLabel="卡片的卡组"
              button={
                <button type="button" className="min-h-11 rounded-full px-3 text-[14px] text-ink-2 hover:bg-wash">
                  {card.decks.length ? card.decks.map((d) => decks.find((x) => x.id === d)?.title || "卡组").join("、") : "卡组"}
                </button>
              }
            >
              <div className="max-h-60 overflow-y-auto scroll-thin">
                {decks.map((d) => {
                  const has = card.decks.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      data-keep-open=""
                      className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[14px] text-ink hover:bg-wash"
                      onClick={() => patch({ decks: has ? card.decks.filter((x) => x !== d.id) : [...card.decks, d.id] })}
                    >
                      <CheckCircle checked={has} size={16} /> {d.title}
                    </button>
                  );
                })}
                {decks.length === 0 && <div className="px-2.5 py-2 text-[13px] text-ink-3">暂无卡组</div>}
              </div>
            </PopMenu>
            <PopMenu
              side="top"
              align="right"
              menuLabel="更多操作"
              button={
                <button type="button" aria-label="更多操作" className="flex size-10 items-center justify-center rounded-full text-ink-2 hover:bg-wash">
                  <IconMore size={18} />
                </button>
              }
            >
              <button type="button" className="flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-[14.5px] text-ink hover:bg-wash" onClick={reference}>
                {`引用本卡问${cmodalBrand}`}
              </button>
              <button
                type="button"
                className="flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-[14.5px] text-ink hover:bg-wash"
                onClick={async () => {
                  const updated = await patch({ mastered: !card.mastered });
                  if (updated) toast(updated.mastered ? "已标为「已掌握」，不再复习" : "已放回每日复习");
                }}
              >
                {card.mastered ? "放回每日复习" : "不用再复习"}
              </button>
              {card.left ? (
                <button
                  type="button"
                  className="flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-[14.5px] text-ink hover:bg-wash"
                  onClick={async () => {
                    try {
                      const updated = await api<CardData>(`/api/cards/${card.id}/restore`, { method: "POST" });
                      onChanged(updated);
                      toast("已放回记忆");
                    } catch (e: any) {
                      toast(e?.message || "操作失败", { danger: true });
                    }
                  }}
                >
                  放回记忆
                </button>
              ) : (
                <button
                  type="button"
                  className="flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-[14.5px] text-danger hover:bg-wash"
                  onClick={async () => {
                    try {
                      await api(`/api/cards/${card.id}`, { method: "DELETE" });
                      toast("已移出记忆");
                      onClose();
                      useApp.getState().loadMemorySummary().catch(() => {});
                    } catch (e: any) {
                      toast(e?.message || "操作失败", { danger: true });
                    }
                  }}
                >
                  移出记忆
                </button>
              )}
            </PopMenu>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CardEditor({
  card,
  onClose,
  onSaved,
}: {
  card: CardData;
  onClose: () => void;
  onSaved: (c: CardData) => void;
}) {
  const [kind, setKind] = useState<"blanks" | "question">(card.prompt?.kind === "question" ? "question" : "blanks");
  const frontInit = useMemo(() => {
    if (card.prompt?.kind === "blanks" && card.prompt.text != null) {
      const text = card.prompt.text;
      const blanks = card.prompt.blanks || [];
      let out = "";
      let pos = 0;
      for (const b of blanks) {
        out += text.slice(pos, b[0]) + "{{" + text.slice(b[0], b[1]) + "}}";
        pos = b[1];
      }
      out += text.slice(pos);
      return out;
    }
    return "";
  }, [card]);
  const [front, setFront] = useState(frontInit || (card.highlight?.text || ""));
  const [question, setQuestion] = useState(card.prompt?.kind === "question" ? card.prompt.question || "" : "");
  const [back, setBack] = useState(card.back || "");
  const [busy, setBusy] = useState(false);
  const frontRef = useRef<HTMLTextAreaElement>(null);

  const makeBlank = () => {
    const el = frontRef.current;
    if (!el) return;
    const s = el.selectionStart;
    const e = el.selectionEnd;
    if (s === e) {
      toast("先选中要挖空的文字");
      return;
    }
    const sel = front.slice(s, e);
    const next = front.slice(0, s) + "{{" + sel + "}}" + front.slice(e);
    if (((next.match(/\{\{/g) || []).length) > 16) {
      toast("挖空最多 16 处");
      return;
    }
    setFront(next);
    window.setTimeout(() => {
      el.focus();
      el.setSelectionRange(s + 2, e + 2);
    }, 0);
  };

  const save = async () => {
    setBusy(true);
    try {
      const body: any = { back, rev: card.rev };
      if (kind === "question") body.question = question.trim();
      else body.front = front;
      const res = await api<CardData & { conflict?: boolean }>(`/api/cards/${card.id}`, { method: "PATCH", body });
      if (res.conflict) {
        toast("卡片已在别处修改，已加载最新版，请核对后再编辑", { danger: true });
        onSaved(res);
        return;
      }
      toast("卡片已保存");
      onSaved(res);
    } catch (e: any) {
      toast("保存卡片失败：" + (e?.message || e), { danger: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={onClose} label="改卡">
      <div className="flex flex-col gap-3 p-1">
        <h2 className="text-[17px] font-semibold text-ink">改卡</h2>
        <div className="xz-seg w-fit" role="group" aria-label="正面类型">
          <button type="button" aria-pressed={kind === "blanks"} onClick={() => setKind("blanks")}>挖空</button>
          <button type="button" aria-pressed={kind === "question"} onClick={() => setKind("question")}>提问</button>
        </div>
        {kind === "blanks" ? (
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="xz-label !mb-0" htmlFor="ce-front">正面</label>
              <button type="button" className="rounded-lg bg-sunken px-2.5 py-1 text-[13px] text-ink hover:bg-selected" onClick={makeBlank}>
                挖空
              </button>
            </div>
            <textarea
              ref={frontRef}
              id="ce-front"
              className="xz-input"
              rows={4}
              maxLength={1700}
              value={front}
              onChange={(e) => setFront(e.target.value)}
            />
            <div className="xz-hint">用 {"{{答案}}"} 标出挖空处；选中文字后点「挖空」，最多 16 处。</div>
          </div>
        ) : (
          <div>
            <label className="xz-label" htmlFor="ce-q">正面</label>
            <textarea
              id="ce-q"
              className="xz-input"
              rows={3}
              maxLength={300}
              placeholder="输入问题，可分行说明背景"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
            />
          </div>
        )}
        <div>
          <label className="xz-label" htmlFor="ce-back">背面</label>
          <textarea
            id="ce-back"
            className="xz-input"
            rows={3}
            maxLength={1500}
            placeholder="输入答案（留空时显示划线原文和批注）"
            value={back}
            onChange={(e) => setBack(e.target.value)}
          />
        </div>
        {kind === "blanks" && front.trim() && (
          <div>
            <div className="xz-label">复习预览</div>
            <div className="rounded-xl bg-panel px-3.5 py-3 text-[15px]">
              <ClozePreview front={front} />
            </div>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="min-h-11 rounded-[10px] bg-sunken px-4 text-[15px] text-ink hover:bg-selected" onClick={onClose}>取消</button>
          <button type="button" disabled={busy} className="min-h-11 rounded-[10px] bg-accent px-4 text-[15px] text-on-accent disabled:opacity-50" onClick={save}>
            {busy ? "正在保存…" : "保存"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function ClozePreview({ front }: { front: string }) {
  const parts: React.ReactNode[] = [];
  let i = 0;
  let k = 0;
  let buf = "";
  const flush = () => {
    if (buf) {
      parts.push(<span key={`t${k++}`}>{buf}</span>);
      buf = "";
    }
  };
  while (i < front.length) {
    if (front.startsWith("{{", i)) {
      const j = front.indexOf("}}", i + 2);
      if (j >= 0) {
        flush();
        const ans = front.slice(i + 2, j);
        parts.push(
          <span key={`b${k++}`} className="cloze-review-blank rounded px-1" style={{ background: "var(--marked)", borderRadius: 4 }}>
            {ans}
          </span>
        );
        i = j + 2;
        continue;
      }
    }
    buf += front[i];
    i++;
  }
  flush();
  return <div className="whitespace-pre-wrap">{parts}</div>;
}

function DeckEditorDialog({
  deck,
  tags,
  onClose,
  onSaved,
}: {
  deck?: Deck;
  tags: Tag[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(deck?.title || "");
  const [deckTags, setDeckTags] = useState<string[]>(deck?.tags || []);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!title.trim()) {
      toast("卡组名称不能为空", { danger: true });
      return;
    }
    if (deckTags.length > 10) {
      toast("每个卡组最多选择 10 个标签", { danger: true });
      return;
    }
    setBusy(true);
    try {
      if (deck) await api(`/api/decks/${deck.id}`, { method: "PATCH", body: { title: title.trim(), tags: deckTags } });
      else await api("/api/decks", { body: { title: title.trim(), tags: deckTags } });
      toast(deck ? "卡组已保存" : "卡组已创建");
      onSaved();
    } catch (e: any) {
      toast(e?.message || "保存失败", { danger: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} label={deck ? "编辑卡组" : "新建卡组"}>
      <div className="flex flex-col gap-3 p-1">
        <h2 className="text-[17px] font-semibold text-ink">{deck ? "编辑卡组" : "新建卡组"}</h2>
        <div>
          <label className="xz-label" htmlFor="deck-title">名称</label>
          <input id="deck-title" className="xz-input" maxLength={30} placeholder="如「电磁感应 易错点」" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <div className="xz-label">按标签添加</div>
          <p className="mb-1.5 text-[13px] leading-relaxed text-ink-3">
            带有任一所选标签的卡片会自动加入卡组，以后添加标签也适用。还可在卡片的「卡组」中逐张添加或移除。每个卡组最多选择 10 个标签。
          </p>
          <div className="flex flex-wrap gap-1.5">
            {tags.map((t) => {
              const has = deckTags.includes(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  className="xz-chip"
                  aria-pressed={has}
                  onClick={() => setDeckTags((prev) => (has ? prev.filter((x) => x !== t.id) : prev.length >= 10 ? prev : [...prev, t.id]))}
                >
                  {t.title}
                </button>
              );
            })}
            {tags.length === 0 && <span className="text-[13px] text-ink-3">暂无标签。</span>}
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="min-h-11 rounded-[10px] bg-sunken px-4 text-[15px] text-ink hover:bg-selected" onClick={onClose}>取消</button>
          <button type="button" disabled={busy} className="min-h-11 rounded-[10px] bg-accent px-4 text-[15px] text-on-accent disabled:opacity-50" onClick={save}>
            {deck ? "保存" : "创建"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
