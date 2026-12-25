import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, fileUrl, streamChat, uploadFile } from "../../api/client";
import { chatPath, navigate } from "../../lib/router";
import { cls, fmtRelative } from "../../lib/format";
import { useMediaQuery } from "../../lib/hooks";
import { buildUserParts, extractMainText, parseUserParts, type QuoteItem } from "../../lib/msg";
import { parseBlocks, type BlockNode } from "../../lib/blocks";
import { toast, useApp } from "../../store";
import type { Chat, ChatDetail, Message, ModelInfo, ModePolicy } from "../../types";
import { AssistantMessage } from "./AssistantMessage";
import { Composer, EFFORT_IDS, effortLabel, type PendingFile, type PendingQuote, type PendingSteer } from "../Composer";
import { SearchDialog } from "../SearchDialog";
import { ShareDialog } from "../ShareDialog";
import { PageDialog, type PageNode, type PageStackEntry } from "./PageDialog";
import { SelectionToolbar, applyHighlightsToDom } from "./SelectionToolbar";
import { UserMessage } from "./UserMessage";
import { IconArrowDown, IconArrowUp, IconBook, IconCheckCircle, IconChevronRight, IconCircle, IconFolder, IconFullscreen, IconMinimize, IconPanelLeftOpen, IconSearch, IconShare, IconShot, IconX } from "../icons";
import { CheckCircle, Spinner } from "../ui";
import { ToastHost } from "../ui";

const MAX_FILES = 20;
const MAX_FILE_SIZE = 30 * 1024 * 1024;
const MAX_QUOTES = 8;

const GREETING_LINES = [
  "我们必须知道，我们必将知道",
  "我们向未知发问，也向未来作答",
  "我们求解，故我们前行；我们思考，故我们存在",
  "我们计算，我们理解，我们创造",
  "让好奇先行，让答案随后",
  "问题打开世界，思考照亮路径",
  "以有限之身，问无限之事",
];

const EASE_OUT = (() => {
  const f = (x: number) => 1 - (1 + 6.6 * x) * Math.exp(-6.6 * x);
  const t = `linear(${Array.from({ length: 25 }, (_, i) => (f(i / 24) / f(1)).toFixed(4)).join(", ")})`;
  try {
    if (typeof CSS !== "undefined" && CSS.supports("transition-timing-function", t)) return t;
  } catch {}
  return "cubic-bezier(0.3, 0, 0, 1)";
})();

interface LeaveSnapshot {
  at: number;
  composerTop: number | null;
  ghost: { node: HTMLElement; left: number; top: number; width: number } | null;
}

const STARTERS_GENERAL = [
  { intent: "check", title: "核对作业", desc: "讲错题，也讲值得讲的题" },
  { intent: "distill", title: "整理课堂笔记", desc: "讲义和笔记精讲" },
  { intent: "exam", title: "整卷精讲", desc: "试卷逐题精讲" },
];

interface LiveState {
  id: string;
  parts: any[];
  metadata: any;
  error?: string | null;
  streaming?: boolean;
}

interface Mention {
  id: string;
  title: string;
}

function pickModelId(models: ModelInfo[], policy: ModePolicy | undefined, current: string | undefined): string {
  if (!models.length) return "";
  if (policy?.lockedModel && models.some((m) => m.id === policy.lockedModel)) return policy.lockedModel;
  if (current && models.some((m) => m.id === current)) return current;
  if (policy?.defaultModel && models.some((m) => m.id === policy.defaultModel)) return policy.defaultModel;
  return models[0].id;
}

function pickEffortId(model: ModelInfo | undefined, policy: ModePolicy | undefined, current: string | undefined): string {
  const valid = (v: any) => typeof v === "string" && (EFFORT_IDS as readonly string[]).includes(v);
  if (policy?.lockedEffort && valid(policy.lockedEffort)) return policy.lockedEffort;
  if (model?.lockedEffort && valid(model.lockedEffort)) return model.lockedEffort;
  if (valid(current)) return current as string;
  if (valid(policy?.defaultEffort)) return policy!.defaultEffort;
  if (valid(model?.defaultEffort)) return model!.defaultEffort!;
  return "high";
}

function textOfAssistantParts(parts: any[]): string {
  const texts = (parts || []).filter((p) => p.type === "text" && p.text).map((p) => p.text as string);
  let joined = "";
  for (const t of texts) {
    if (!joined) joined = t;
    else if (joined.endsWith("\n") || t.startsWith("\n")) joined += t;
    else joined += "\n\n" + t;
  }
  return joined;
}

function findPageByAnchor(nodes: BlockNode[], anchor: string): { node: PageNode; siblings: PageNode[] } | null {
  const walk = (list: BlockNode[]): { node: PageNode; siblings: PageNode[] } | null => {
    const siblings = list.filter((n): n is PageNode => n.type === "page");
    for (const p of siblings) {
      if (p.anchor === anchor) return { node: p, siblings };
      const inner = walk(p.children);
      if (inner) return inner;
    }
    for (const n of list) {
      if (n.type === "details") {
        const inner = walk(n.children);
        if (inner) return inner;
      }
    }
    return null;
  };
  return walk(nodes);
}

export function ChatPane({ routeChatId }: { routeChatId: string | null }) {
  const models = useApp((s) => s.models);
  const modes = useApp((s) => s.modes);
  const setUi = useApp((s) => s.setUi);
  const upsertChat = useApp((s) => s.upsertChat);
  const loadChats = useApp((s) => s.loadChats);
  const loadMemorySummary = useApp((s) => s.loadMemorySummary);
  const composerInject = useApp((s) => s.composerInject);
  const sidebarCollapsed = useApp((s) => s.sidebarCollapsed);
  const setSidebarCollapsed = useApp((s) => s.setSidebarCollapsed);
  const chats = useApp((s) => s.chats);
  const longShotChatId = useApp((s) => s.longShotChatId);
  const setLongShotStore = useApp((s) => s.setLongShot);
  const coarsePointer = useMediaQuery("(pointer: coarse)");
  const wideScreen = useMediaQuery("(min-width: 768px)");

  const rootRef = useRef<HTMLDivElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLDivElement>(null);
  const composerWrapRef = useRef<HTMLDivElement>(null);
  const leaveSnapshot = useRef<LeaveSnapshot | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const sendingRef = useRef(false);
  const loadedChatIdRef = useRef<string | null>(null);

  const [loadedChatId, setLoadedChatId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ChatDetail | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [branches, setBranches] = useState<Record<string, string[]>>({});
  const [highlights, setHighlights] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [live, setLive] = useState<LiveState | null>(null);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [pendingSteers, setPendingSteers] = useState<PendingSteer[]>([]);
  const pendingSteersRef = useRef<PendingSteer[]>([]);
  const [text, setText] = useState("");
  const [mentions, setMentions] = useState<Mention[]>([]);
  const [quotes, setQuotes] = useState<PendingQuote[]>([]);
  const [files, setFiles] = useState<PendingFile[]>([]);
  const filesRef = useRef<PendingFile[]>([]);
  const [intent, setIntent] = useState<string | null>(null);
  const [modelId, setModelId] = useState("");
  const [effortId, setEffortId] = useState("high");
  const [webSearch, setWebSearch] = useState<boolean>(() => {
    try {
      return localStorage.getItem("xz-web-search") !== "0";
    } catch {
      return true;
    }
  });
  const toggleWebSearch = () => {
    setWebSearch((v) => {
      const next = !v;
      try {
        localStorage.setItem("xz-web-search", next ? "1" : "0");
      } catch {}
      return next;
    });
  };
  const [pageStack, setPageStack] = useState<PageStackEntry[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const [fsSupported, setFsSupported] = useState(false);
  const [isFull, setIsFull] = useState(false);
  const [lead, setLead] = useState<number | undefined>(undefined);
  const [greeting] = useState(() => GREETING_LINES[Math.floor(Math.random() * GREETING_LINES.length)]);
  const nearBottomRef = useRef(true);
  const dragCounter = useRef(0);

  const longShot = !!loadedChatId && longShotChatId === loadedChatId;
  const chatTitle = detail?.chat.title || "";
  const policy: ModePolicy | undefined = modes.general;

  const setFilesBoth = (next: PendingFile[]) => {
    filesRef.current = next;
    setFiles(next);
  };
  const updateFile = (id: string, patch: Partial<PendingFile>) => {
    const next = filesRef.current.map((f) => (f.id === id ? { ...f, ...patch } : f));
    filesRef.current = next;
    setFiles(next);
  };
  const setSteersBoth = (next: PendingSteer[]) => {
    pendingSteersRef.current = next;
    setPendingSteers(next);
  };

  // ---------- load / route sync ----------
  const applyHighlights = useCallback(async (chatId: string) => {
    try {
      const list = await api<any[]>(`/api/highlights?chatId=${encodeURIComponent(chatId)}`);
      setHighlights(list || []);
    } catch {
      setHighlights([]);
    }
  }, []);

  useEffect(() => {
    if (routeChatId === loadedChatIdRef.current) {
      if (loadedChatId !== routeChatId) setLoadedChatId(routeChatId);
      return;
    }
    if (routeChatId) {
      if (sendingRef.current && loadedChatIdRef.current !== routeChatId) {
        abortRef.current?.abort();
      }
      let cancelled = false;
      setLoading(true);
      setPageStack([]);
      setErrorBanner(null);
      api<ChatDetail>(`/api/chats/${encodeURIComponent(routeChatId)}`)
        .then((d) => {
          if (cancelled) return;
          setDetail(d);
          setMessages(d.messages || []);
          setBranches(d.branches || {});
          loadedChatIdRef.current = d.chat.id;
          setLoadedChatId(d.chat.id);
          const ls = useApp.getState().longShotChatId;
          if (ls && ls !== d.chat.id) useApp.getState().setLongShot(null);
          setModelId(pickModelId(models, modes[d.chat.mode], d.chat.model));
          setEffortId(pickEffortId(models.find((m) => m.id === (d.chat.model || pickModelId(models, modes[d.chat.mode], d.chat.model))), modes[d.chat.mode], d.chat.effort));
          setPageStack([]);
          applyHighlights(d.chat.id);
        })
        .catch((e: any) => {
          toast(e?.message || "加载对话失败", { danger: true });
          navigate("/", { replace: true });
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    } else {
      // draft home
      if (loadedChatIdRef.current !== null) {
        abortRef.current?.abort();
        loadedChatIdRef.current = null;
        setLoadedChatId(null);
        setDetail(null);
        setMessages([]);
        setBranches({});
        setPageStack([]);
        setHighlights([]);
      }
      if (useApp.getState().longShotChatId) useApp.getState().setLongShot(null);
      setErrorBanner(null);
    }
  }, [routeChatId]);

  // Sync model/effort defaults when mode/model list changes for draft
  useEffect(() => {
    if (!loadedChatId) {
      const mid = pickModelId(models, policy, undefined);
      setModelId(mid);
      setEffortId(pickEffortId(models.find((m) => m.id === mid), policy, undefined));
    }
  }, [models.length, loadedChatId]);

  useEffect(() => { loadedChatIdRef.current = loadedChatId; }, [loadedChatId]);

  // apply highlights after DOM updates
  useEffect(() => {
    if (transcriptRef.current) {
      applyHighlightsToDom(transcriptRef.current, highlights);
    }
  }, [highlights, messages, live]);

  // fullscreen capability
  useEffect(() => {
    setFsSupported(typeof document.documentElement.requestFullscreen === "function");
    const onFs = () => setIsFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // long screenshot mode: the whole document scrolls; expose scroll position via data-long-shot
  // (top/mid/end/still) so touch-action lets native mobile scrolling screenshots pan.
  useEffect(() => {
    if (!longShot) return;
    const root = document.documentElement;
    let raf = 0;
    const compute = () => {
      raf = 0;
      const se = document.scrollingElement ?? document.documentElement;
      const max = se.scrollHeight - se.clientHeight;
      const state = max < 1 ? "still" : se.scrollTop < 1 ? "top" : se.scrollTop > max - 1 ? "end" : "mid";
      if (root.dataset.longShot !== state) root.dataset.longShot = state;
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(compute);
    };
    compute();
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    ro?.observe(document.body);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      useApp.getState().setLongShot(null);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      ro?.disconnect();
      window.removeEventListener("keydown", onKey);
      delete root.dataset.longShot;
    };
  }, [longShot]);

  // message from viz iframe (vizHost.ask)
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (!e.data || typeof e.data !== "object" || e.data.type !== "xz-viz-ask") return;
      const q = String(e.data.question || "").trim();
      if (!q) return;
      setText((prev) => (prev.trim() ? prev.replace(/\s*$/, "") + "\n" + q : q));
      window.setTimeout(() => textareaRef.current?.focus(), 30);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  // global composer injections (card ask etc.)
  useEffect(() => {
    if (!composerInject) return;
    if (composerInject.kind === "text") {
      const q = String(composerInject.payload?.text || "");
      if (q) {
        setText((prev) => (prev.trim() ? prev.replace(/\s*$/, "") + "\n" + q : q));
        window.setTimeout(() => textareaRef.current?.focus(), 30);
      }
    } else if (composerInject.kind === "quote") {
      addQuote(composerInject.payload);
    } else if (composerInject.kind === "card") {
      const card = composerInject.payload;
      addQuote({
        messageId: "",
        text: (card.front || "") + (card.back ? "\n答案：" + card.back : ""),
        before: "",
        after: "",
        card: { front: card.front || "", answer: card.back || "" },
      });
    }
  }, [composerInject?.seq]);

  // Ctrl/Cmd+K opens the conversation search dialog
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "k" || e.key === "K")) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // intent FLIP animation
  useEffect(() => {
    if (!intent) return;
    const root = rootRef.current;
    if (!root) return;
    const cardTitle = root.querySelector(`[data-starter="${intent}"] [data-starter-title]`) as HTMLElement | null;
    const pillLabel = root.querySelector("[data-label]") as HTMLElement | null;
    if (!cardTitle || !pillLabel) return;
    const a = cardTitle.getBoundingClientRect();
    const b = pillLabel.getBoundingClientRect();
    if (!a.width || !b.width) return;
    const sx = a.width / b.width;
    const sy = a.height / b.height;
    const dx = a.left - b.left;
    const dy = a.top - b.top;
    try {
      pillLabel.animate(
        [
          { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, transformOrigin: "0 0", opacity: 0.4 },
          { transform: "none", opacity: 1 },
        ],
        { duration: 300, easing: "cubic-bezier(0.16,1,0.3,1)" }
      );
    } catch {}
  }, [intent]);

  // ---------- scroll ----------
  const scrollToBottom = (smooth = false) => {
    const el = logRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  };

  useLayoutEffect(() => {
    if (nearBottomRef.current) {
      const el = logRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [messages, live]);

  useEffect(() => {
    if (!live && !loading) {
      nearBottomRef.current = true;
      scrollToBottom();
    }
  }, [loadedChatId]);

  const onScroll = () => {
    const el = logRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    nearBottomRef.current = near;
    setAtBottom(near);
  };

  // ---------- home (new chat) centered layout ----------
  const isEmpty = !loading && messages.length === 0 && !live;
  const wideLayout = wideScreen && !(coarsePointer && typeof screen !== "undefined" && Math.min(screen.width, screen.height) < 520);
  const centered = isEmpty && wideLayout && !longShot;

  const computeLead = useCallback(() => {
    const pane = paneRef.current;
    const log = logRef.current;
    const comp = composerWrapRef.current;
    const hero = heroRef.current;
    if (!pane || !log || !comp || !hero) return;
    const hs = getComputedStyle(hero);
    const heroPad = (parseFloat(hs.paddingTop) || 0) + (parseFloat(hs.paddingBottom) || 0);
    const free = pane.clientHeight - (log.scrollHeight - heroPad) - comp.offsetHeight;
    const next = Math.max(24, Math.round(free * 0.4));
    setLead((prev) => (prev === undefined || Math.abs(prev - next) > 1 ? next : prev));
  }, []);

  useLayoutEffect(() => {
    if (!centered) {
      setLead(undefined);
      return;
    }
    computeLead();
    const pane = paneRef.current;
    const hero = heroRef.current;
    const comp = composerWrapRef.current;
    if (!pane || !hero || typeof ResizeObserver === "undefined") return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(computeLead);
    });
    ro.observe(pane);
    ro.observe(hero);
    if (comp) ro.observe(comp);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [centered, computeLead]);

  const captureLeave = useCallback(() => {
    if (!centered) return;
    const pane = paneRef.current;
    const hero = heroRef.current;
    const comp = composerWrapRef.current;
    if (!pane || !hero || !comp || typeof hero.animate !== "function") {
      leaveSnapshot.current = null;
      return;
    }
    const paneRect = pane.getBoundingClientRect();
    const heroRect = hero.getBoundingClientRect();
    const clone = hero.cloneNode(true) as HTMLElement;
    leaveSnapshot.current = {
      at: Date.now(),
      composerTop: comp.getBoundingClientRect().top,
      ghost: { node: clone, left: heroRect.left - paneRect.left, top: heroRect.top - paneRect.top, width: heroRect.width },
    };
  }, [centered]);

  const prevCenteredRef = useRef(centered);
  useLayoutEffect(() => {
    const was = prevCenteredRef.current;
    prevCenteredRef.current = centered;
    if (!was || centered) return;
    const snap = leaveSnapshot.current;
    leaveSnapshot.current = null;
    if (!snap || Date.now() - snap.at > 3000) return;
    // composer slides from the centered spot down to its normal bottom position
    const comp = composerWrapRef.current;
    if (comp && snap.composerTop !== null && typeof comp.animate === "function") {
      const delta = snap.composerTop - comp.getBoundingClientRect().top;
      if (Math.abs(delta) >= 1) {
        try {
          comp.animate([{ transform: `translateY(${delta}px)` }, { transform: "none" }], { duration: 300, easing: EASE_OUT });
        } catch {}
      }
    }
    // the old greeting/starters page fades out in place over the new transcript
    const pane = paneRef.current;
    if (pane && snap.ghost) {
      const { node, left, top, width } = snap.ghost;
      node.setAttribute("aria-hidden", "true");
      (node as any).inert = true;
      node.setAttribute("data-ghost", "");
      Object.assign(node.style, {
        position: "absolute",
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        margin: "0",
        pointerEvents: "none",
        zIndex: "5",
      });
      pane.appendChild(node);
      const remove = () => node.remove();
      try {
        const anim = node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: EASE_OUT, fill: "forwards" });
        anim.finished.then(remove, remove);
      } catch {}
      window.setTimeout(remove, 700);
    }
  }, [centered]);

  // ---------- quotes / files ----------
  const addQuote = (q: QuoteItem) => {
    setQuotes((prev) => {
      if (prev.length >= MAX_QUOTES) {
        toast("一条消息最多引用 8 段");
        return prev;
      }
      const key = "q_" + Math.random().toString(36).slice(2);
      return [...prev, { ...q, key }];
    });
  };

  const addFiles = (fileList: File[]) => {
    if (!fileList.length) return;
    const current = filesRef.current;
    let room = MAX_FILES - current.length;
    for (const file of fileList) {
      const name = file.name || "file";
      const ext = (name.split(".").pop() || "").toLowerCase();
      const isImage = (file.type || "").startsWith("image/");
      const allowed = isImage || file.type === "application/pdf" || ["txt", "md", "markdown"].includes(ext) || ["text/plain", "text/markdown", "text/x-markdown"].includes(file.type);
      if (!allowed) {
        if (["doc", "docx"].includes(ext)) toast("Word 文档请先另存为 PDF 再发送", { danger: true });
        else toast("格式不支持，可用图片、PDF、TXT 或 Markdown", { danger: true });
        continue;
      }
      if (file.size > MAX_FILE_SIZE) {
        toast(`「${name}」超过 30 MB`, { danger: true });
        continue;
      }
      if (room <= 0) {
        toast("一次最多附加 20 个文件", { danger: true });
        break;
      }
      room--;
      const id = "f_" + Math.random().toString(36).slice(2);
      const pf: PendingFile = { id, name, size: file.size, status: "uploading", progress: 0, file, mediaType: file.type || "" };
      setFilesBoth([...filesRef.current, pf]);
    }
    // start uploads for newly added uploading items
    for (const pf of filesRef.current) {
      if (pf.status === "uploading" && pf.file && !(pf as any)._started) {
        (pf as any)._started = true;
        const fid = pf.id;
        const fobj = pf.file;
        uploadFile(fobj, { chatId: loadedChatIdRef.current || "" }, (p) => {
          updateFile(fid, { progress: p });
        })
          .then((res) => {
            updateFile(fid, { status: "uploaded", path: res.path, url: res.url, mediaType: res.mediaType || fobj.type || "" });
          })
          .catch((e: any) => {
            updateFile(fid, { status: "error", error: e?.message || "上传失败" });
          });
      }
    }
  };

  const retryFile = (id: string) => {
    const pf = filesRef.current.find((f) => f.id === id);
    if (!pf || !pf.file) return;
    (pf as any)._started = false;
    updateFile(id, { status: "uploading", progress: 0, error: undefined });
    (pf as any)._started = true;
    uploadFile(pf.file, { chatId: loadedChatIdRef.current || "" }, (p) => updateFile(id, { progress: p }))
      .then((res) => updateFile(id, { status: "uploaded", path: res.path, url: res.url, mediaType: res.mediaType || pf.file!.type || "" }))
      .catch((e: any) => updateFile(id, { status: "error", error: e?.message || "上传失败" }));
  };

  // ---------- send / stream ----------
  const buildPartsFromComposer = () => {
    const fileParts = filesRef.current
      .filter((f) => f.status === "uploaded" && f.path)
      .map((f) => ({ path: f.path!, url: f.url || "", filename: f.name, mediaType: f.mediaType || "" }));
    const mentionObjs = mentions.map((m) => {
      const token = "@" + m.title;
      const start = text.indexOf(token);
      return { id: m.id, title: m.title, at: Date.now(), start: start >= 0 ? start : 0, end: start >= 0 ? start + token.length : 0 };
    }).filter((m) => m.end > 0);
    return buildUserParts({
      text: text.trim(),
      intent,
      quotes,
      files: fileParts,
      mentions: mentionObjs,
    });
  };

  const hasComposerContent = () => !!text.trim() || quotes.length > 0 || filesRef.current.some((f) => f.status === "uploaded");

  const clearComposer = (keepIntent = true) => {
    setText("");
    setMentions([]);
    setQuotes([]);
    setFilesBoth([]);
    if (!keepIntent) setIntent(null);
  };

  const sendParts = async (parts: any[], opts: { editOf?: string; steer?: boolean; isEdit?: boolean } = {}) => {
    if (sendingRef.current) return;
    if (!parts.length) return;
    setErrorBanner(null);
    let chatId = loadedChatIdRef.current;
    if (!chatId) {
      try {
        const chat = await api<Chat>("/api/chats", { body: { mode: "general" } });
        chatId = chat.id;
        upsertChat(chat);
        loadedChatIdRef.current = chatId;
        setLoadedChatId(chatId);
        setDetail({ chat, messages: [], branches: {} });
        navigate(chatPath(chatId), { replace: true });
      } catch (e: any) {
        toast(e?.message || "新建对话失败", { danger: true });
        return;
      }
    }
    if (opts.editOf) {
      // hide the old branch locally while streaming
      setMessages((prev) => {
        const idx = prev.findIndex((m) => m.id === opts.editOf);
        return idx >= 0 ? prev.slice(0, idx) : prev;
      });
    }
    sendingRef.current = true;
    setSending(true);
    setStopping(false);
    nearBottomRef.current = true;
    let liveObj: LiveState = { id: "pending", parts: [], metadata: { startedAt: Date.now() }, streaming: true };
    let gotError = false;
    let doneReceived = false;
    const controller = new AbortController();
    abortRef.current = controller;
    const updateLive = (fn: (s: LiveState) => LiveState) => {
      liveObj = fn(liveObj);
      setLive(liveObj);
    };
    try {
      await streamChat(
        chatId,
        { parts, model: modelId || undefined, effort: effortId || undefined, editOf: opts.editOf, webSearch },
        (ev) => {
          const closeReasoning = (parts2: any[]) => {
            const li = parts2.length - 1;
            const lastP = parts2[li];
            if (lastP && lastP.type === "reasoning" && !lastP.endedAt) {
              parts2[li] = { ...lastP, endedAt: Date.now() };
            }
          };
          switch (ev.type) {
            case "saved": {
              setMessages((prev) => [...prev, ev.userMessage]);
              liveObj = { id: ev.assistantId, parts: [], metadata: { startedAt: Date.now() }, streaming: true };
              setLive(liveObj);
              upsertChat({ id: chatId!, updatedAt: Date.now() });
              if (detail?.chat.doneAt) {
                // sending on a done chat reopens it
                upsertChat({ id: chatId!, doneAt: null });
              }
              break;
            }
            case "reasoning-delta": {
              updateLive((s) => {
                const parts2 = s.parts.slice();
                const last = parts2[parts2.length - 1];
                if (last && last.type === "reasoning") parts2[parts2.length - 1] = { ...last, text: (last.text || "") + ev.delta };
                else parts2.push({ type: "reasoning", text: ev.delta, startedAt: Date.now() });
                return { ...s, parts: parts2 };
              });
              break;
            }
            case "text-delta": {
              updateLive((s) => {
                const parts2 = s.parts.slice();
                closeReasoning(parts2);
                const last = parts2[parts2.length - 1];
                if (last && last.type === "text") parts2[parts2.length - 1] = { ...last, text: (last.text || "") + ev.delta };
                else parts2.push({ type: "text", text: ev.delta });
                return { ...s, parts: parts2 };
              });
              break;
            }
            case "tool-start": {
              updateLive((s) => {
                const parts2 = s.parts.slice();
                closeReasoning(parts2);
                parts2.push({ type: "tool", toolCallId: ev.toolCallId, toolName: ev.toolName, input: ev.input, label: ev.label, state: "running", output: null });
                return { ...s, parts: parts2 };
              });
              break;
            }
            case "tool-result": {
              updateLive((s) => ({
                ...s,
                parts: s.parts.map((p) =>
                  p.type === "tool" && p.toolCallId === ev.toolCallId
                    ? { ...p, state: ev.state, output: ev.output, errorText: ev.errorText, label: ev.label || p.label }
                    : p
                ),
              }));
              break;
            }
            case "usage": {
              updateLive((s) => ({ ...s, metadata: { ...s.metadata, usage: ev.usage } }));
              if (typeof ev.balance === "number") {
                const u = useApp.getState().user;
                if (u) useApp.getState().setUser({ ...u, balance: ev.balance });
              }
              break;
            }
            case "error": {
              gotError = true;
              updateLive((s) => ({ ...s, error: ev.message, metadata: { ...s.metadata, error: ev.message } }));
              break;
            }
            case "done": {
              doneReceived = true;
              break;
            }
          }
        },
        controller.signal
      );
    } catch (e: any) {
      if (e?.name === "AbortError") {
        // user navigated away / hard abort
      } else {
        const msg = e?.message || "发送失败";
        setErrorBanner(msg);
        toast(msg, { danger: true });
        gotError = true;
      }
    } finally {
      abortRef.current = null;
      sendingRef.current = false;
      setSending(false);
      setStopping(false);
      const stillHere = loadedChatIdRef.current === chatId;
      if (!stillHere) setLive(null);
      try {
        const d = await api<ChatDetail>(`/api/chats/${encodeURIComponent(chatId)}`);
        upsertChat({ ...d.chat, working: false });
        if (stillHere) {
          // swap the live message for the persisted one in one render: same key + same slot,
          // so AssistantMessage is reused instead of remounting (no replayed rise animation)
          setDetail(d);
          setMessages(d.messages || []);
          setBranches(d.branches || {});
          applyHighlights(chatId!);
        }
      } catch {}
      setLive(null);
      loadChats().catch(() => {});
      loadMemorySummary().catch(() => {});
      // flush steer queue
      if (!gotError || doneReceived) {
        const q = pendingSteersRef.current;
        if (q.length) {
          const first = q[0];
          setSteersBoth(q.slice(1));
          window.setTimeout(() => {
            sendPartsRef.current([{ type: "text", text: "[[steer]]" }, ...first.parts], { steer: true });
          }, 30);
        }
      }
    }
  };
  const sendPartsRef = useRef(sendParts);
  sendPartsRef.current = sendParts;

  const sendText = (t: string) => {
    captureLeave();
    const parts = buildUserParts({ text: t });
    sendPartsRef.current(parts);
  };

  const handleComposerSend = () => {
    const uploading = filesRef.current.some((f) => f.status === "uploading");
    const failed = filesRef.current.some((f) => f.status === "error");
    if (uploading) {
      toast("文件上传完成后才能发送");
      return;
    }
    if (failed) {
      toast("有文件上传失败，请重试或移除后再发送");
      return;
    }
    const parts = buildPartsFromComposer();
    if (!parts.length || (!text.trim() && !quotes.length && !filesRef.current.some((f) => f.status === "uploaded"))) {
      return;
    }
    if (sendingRef.current) {
      // enqueue as steer
      const steerParts = buildUserParts({ text: text.trim(), intent: null, quotes, files: filesRef.current.filter((f) => f.status === "uploaded").map((f) => ({ path: f.path!, url: f.url || "", filename: f.name, mediaType: f.mediaType || "" })) });
      const item: PendingSteer = { id: "s_" + Math.random().toString(36).slice(2), parts: steerParts, text: text.trim() || "（引用/附件补充）" };
      setSteersBoth([...pendingSteersRef.current, item]);
      setText("");
      setMentions([]);
      setQuotes([]);
      setFilesBoth([]);
      return;
    }
    captureLeave();
    clearComposer(true);
    sendPartsRef.current(parts);
  };

  const handleStop = async () => {
    const liveId = live?.id && live.id !== "pending" ? live.id : null;
    if (stopping) {
      abortRef.current?.abort();
      return;
    }
    setStopping(true);
    if (liveId) {
      try {
        await api(`/api/chats/${encodeURIComponent(loadedChatIdRef.current || "")}/stop`, { body: { messageId: liveId } });
      } catch {}
    }
  };

  const handleEditMessage = (messageId: string, newText: string) => {
    if (sendingRef.current) {
      toast("上一条消息还在发送");
      return;
    }
    const orig = messages.find((m) => m.id === messageId);
    if (!orig) return;
    const parsed = parseUserParts(orig.parts || []);
    const filesParts = parsed.files.map((f) => ({ path: f.path, url: f.url || "", filename: f.filename, mediaType: f.mediaType || "" }));
    const parts = buildUserParts({
      text: newText,
      intent: parsed.intent,
      quotes: parsed.quotes,
      files: filesParts,
      mentions: parsed.mentions,
      layer: parsed.layer,
    });
    sendPartsRef.current(parts, { editOf: messageId, isEdit: true });
  };

  const handleSwitchVersion = async (messageId: string, targetId: string) => {
    if (sendingRef.current) return;
    try {
      const detail = await api<ChatDetail>(`/api/chats/${encodeURIComponent(loadedChatIdRef.current || "")}/switch`, { body: { messageId: targetId } });
      setDetail(detail);
      setMessages(detail.messages || []);
      setBranches(detail.branches || {});
      applyHighlights(detail.chat.id);
    } catch (e: any) {
      toast("切换失败：" + (e?.message || e), { danger: true });
    }
  };

  // ---------- selection toolbar handlers ----------
  const handleQuoteFromSelection = (q: QuoteItem) => addQuote(q);
  const handleHighlightFromSelection = async (q: QuoteItem) => {
    const chatId = loadedChatIdRef.current;
    if (!chatId) return;
    try {
      await api("/api/highlights", { body: { chatId, messageId: q.messageId, text: q.text, before: q.before, after: q.after } });
      toast("已划线，可在「笔记本」查看");
      applyHighlights(chatId);
      loadMemorySummary().catch(() => {});
    } catch (e: any) {
      toast("划线失败：" + (e?.message || e), { danger: true });
    }
  };

  // ---------- pages & anchors ----------
  const openPageAt = (node: PageNode, siblings: PageNode[], messageId: string) => {
    const idx = Math.max(0, siblings.indexOf(node));
    setPageStack([{ node, siblings, index: idx, messageId }]);
  };

  const handleAnchor = (anchor: string, label: string) => {
    const pools: { nodes: BlockNode[]; messageId: string }[] = [];
    if (pageStack.length) {
      const top = pageStack[pageStack.length - 1];
      pools.push({ nodes: top.node.children, messageId: top.messageId });
    }
    for (const m of messages) {
      if (m.role !== "assistant") continue;
      pools.push({ nodes: parseBlocks(textOfAssistantParts(m.parts || [])).nodes, messageId: m.id });
    }
    if (live) pools.push({ nodes: parseBlocks(textOfAssistantParts(live.parts || [])).nodes, messageId: live.id });
    for (const pool of pools) {
      const found = findPageByAnchor(pool.nodes, anchor);
      if (found) {
        setPageStack([{ node: found.node, siblings: found.siblings, index: Math.max(0, found.siblings.indexOf(found.node)), messageId: pool.messageId }]);
        return;
      }
    }
    // on-demand generation
    setPageStack([]);
    sendText(`请写出「${label || anchor}」的内容。`);
  };

  // ---------- model / effort change ----------
  const changeModel = async (id: string) => {
    setModelId(id);
    const m = models.find((x) => x.id === id);
    const newEffort = pickEffortId(m, policy, effortId);
    setEffortId(newEffort);
    if (loadedChatIdRef.current) {
      try {
        await api(`/api/chats/${loadedChatIdRef.current}`, { method: "PATCH", body: { model: id, effort: newEffort } });
      } catch {}
    }
    toast(`已切换到 ${m?.label || id}，从下一条消息开始生效`);
  };
  const changeEffort = async (id: string) => {
    setEffortId(id);
    if (loadedChatIdRef.current) {
      try {
        await api(`/api/chats/${loadedChatIdRef.current}`, { method: "PATCH", body: { effort: id } });
      } catch {}
    }
    toast(`已改为${effortLabel(id)}，从下一条消息开始生效`);
  };

  // ---------- derived ----------
  const starters = STARTERS_GENERAL;
  const canSend = hasComposerContent();
  const hasUploading = files.some((f) => f.status === "uploading");

  const handleStarterClick = (it: any) => {
    if (it.intent) {
      setIntent((cur) => (cur === it.intent ? null : it.intent));
    } else if (it.send) {
      setIntent(null);
      sendText(it.send);
    }
  };

  const mentionCandidates = chats.filter((c) => c.id !== loadedChatId).slice(0, 24);

  return (
    <div ref={rootRef} className="xz-pane flex min-h-0 min-w-0 flex-1 flex-col" data-chat={loadedChatId || "draft"}>
      {/* top bar */}
      <header className="xz-longshot-hide relative z-20 box-content flex h-14 shrink-0 items-center gap-1 px-2 pt-[var(--safe-top)] select-none sm:px-4 md:h-[60px]">
        <div className="bar-ground" />
        <button
          type="button"
          aria-label="打开侧栏"
          title="打开侧栏"
          onClick={() => {
            if (window.innerWidth < 768) setUi({ mobileSidebarOpen: true });
            else setSidebarCollapsed(false);
          }}
          className={cls(
            "flex size-10 shrink-0 items-center justify-center rounded-lg text-ink-2 hover:bg-sunken hover:text-ink",
            sidebarCollapsed ? "" : "md:hidden"
          )}
        >
          <IconPanelLeftOpen size={20} />
        </button>
        <h1 className="flex min-w-0 items-center gap-1.5 truncate text-[16px] font-semibold text-ink">
          <span className="truncate">{chatTitle || "新对话"}</span>
          {detail?.chat.doneAt && (
            <span
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ok-soft px-2 py-0.5 text-[12.5px] font-medium text-ok-text"
              title="对话已移至「已完成」，发送消息后自动恢复"
            >
              <IconCheckCircle size={13} /> 已完成
            </span>
          )}
        </h1>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label="搜索对话"
            title="搜索对话（Ctrl+K）"
            onClick={() => setSearchOpen(true)}
            className="flex min-h-10 items-center gap-1 rounded-lg px-2.5 text-[14px] text-ink-2 hover:bg-sunken hover:text-ink"
          >
            <IconSearch size={18} />
            <span className="hidden sm:inline">搜索</span>
          </button>
          {loadedChatId && (
            <button
              type="button"
              aria-label="分享对话"
              title="分享对话"
              onClick={() => setShareOpen(true)}
              className="flex min-h-10 items-center gap-1 rounded-lg px-2.5 text-[14px] text-ink-2 hover:bg-sunken hover:text-ink"
            >
              <IconShare size={18} />
              <span className="hidden sm:inline">分享</span>
            </button>
          )}
          <button
            type="button"
            aria-label="使用手册"
            title="使用手册"
            onClick={() => setUi({ manualOpen: true, manualTab: 0, manualVisitor: false })}
            className="flex min-h-10 items-center gap-1 rounded-lg px-2.5 text-[14px] text-ink-2 hover:bg-sunken hover:text-ink"
          >
            <IconBook size={18} />
            <span className="hidden sm:inline">手册</span>
          </button>
          <button
            type="button"
            aria-label="我的文件"
            title="我的文件"
            onClick={() => setUi({ filesOpen: true })}
            className="flex min-h-10 items-center gap-1 rounded-lg px-2.5 text-[14px] text-ink-2 hover:bg-sunken hover:text-ink"
          >
            <IconFolder size={18} />
            <span className="hidden sm:inline">文件</span>
          </button>
          {fsSupported && (
            <button
              type="button"
              aria-label={isFull ? "退出全屏" : "全屏"}
              title={isFull ? "退出全屏" : "全屏"}
              onClick={() => {
                if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
                else document.documentElement.requestFullscreen?.({ navigationUI: "hide" } as any).catch(() => {});
              }}
              className="flex min-h-10 items-center gap-1 rounded-lg px-2.5 text-[14px] text-ink-2 hover:bg-sunken hover:text-ink"
            >
              {isFull ? <IconMinimize size={18} /> : <IconFullscreen size={18} />}
              <span className="hidden sm:inline">{isFull ? "退出全屏" : "全屏"}</span>
            </button>
          )}
        </div>
      </header>

      {/* long screenshot strip */}
      {longShot && (
        <div data-long-shot-strip className="mx-auto w-full max-w-[48rem] px-4 pb-2 pt-[calc(var(--safe-top)_+_0.75rem)] sm:px-6">
          <div className="rise flex items-center gap-3 rounded-2xl bg-panel py-2 pl-3.5 pr-2">
            <IconShot size={18} className="shrink-0 text-ink-3" />
            <span className="min-w-0 flex-1 text-[14px] leading-snug text-ink-2">
              {coarsePointer ? "现在可用手机长截屏" : "现在可用浏览器整页截图"}
            </span>
            <button type="button" className="min-h-9 rounded-[10px] bg-accent px-3.5 text-[14px] text-on-accent" onClick={() => setLongShotStore(null)}>
              完成
            </button>
          </div>
        </div>
      )}

      {/* transcript area */}
      <div ref={paneRef} className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={logRef}
          role="log"
          aria-label="对话内容"
          onScroll={onScroll}
          data-long-shot-log={longShot ? "" : undefined}
          className={cls(
            "scroll-thin relative",
            centered ? "min-h-0 flex-[0_1_auto]" : "h-full overflow-y-auto overscroll-contain"
          )}
        >
          <div className="mx-auto w-full max-w-[48rem] px-4 pb-8 pt-5 sm:px-6">
            <div ref={transcriptRef} data-transcript className="flex flex-col gap-9">
              {loading && (
                <div className="flex justify-center py-10 text-ink-3">
                  <Spinner size={22} />
                </div>
              )}
              {isEmpty && (
                <div
                  ref={heroRef}
                  className={cls("flex flex-col gap-8 pb-4 sm:gap-10", !centered && "pt-6 sm:pt-14")}
                  style={centered && lead !== undefined ? { paddingTop: lead } : undefined}
                >
                  <div className="rise">
                    <p className="text-center text-[26px] font-semibold tracking-tight text-ink">{greeting}</p>
                  </div>
                  <section>
                    <div className="mb-2 text-[13.5px] font-medium text-ink-3">常用</div>
                    <ul className="grid gap-2.5 sm:grid-cols-3">
                      {starters.map((it: any, i) => {
                        const selected = !!it.intent && intent === it.intent;
                        return (
                          <li key={it.title} className="rise" style={{ animationDelay: `${i * 40}ms` }}>
                            <button
                              type="button"
                              data-starter={it.intent || undefined}
                              aria-pressed={it.intent ? selected : undefined}
                              onClick={() => handleStarterClick(it)}
                              className={cls(
                                "flex h-full min-h-[68px] w-full items-center gap-3 rounded-2xl px-4 py-3 text-left transition-[background-color,box-shadow,translate] duration-200",
                                selected
                                  ? "bg-accent-soft ring-1 ring-accent-line"
                                  : "bg-panel hover:-translate-y-px hover:bg-wash"
                              )}
                            >
                              <span className="min-w-0 flex-1">
                                <span
                                  data-starter-title
                                  className={cls("block text-[16px] font-medium", selected ? "text-accent-text" : "text-ink")}
                                >
                                  {it.title}
                                </span>
                                <span className="mt-0.5 block text-[13.5px] text-ink-3">{it.desc}</span>
                              </span>
                              {selected ? (
                                <span className="pop-in shrink-0 text-accent">
                                  <CheckCircle checked size={22} />
                                </span>
                              ) : it.intent ? (
                                <IconCircle size={21} className="shrink-0 text-ink-4" />
                              ) : (
                                <IconChevronRight size={18} className="shrink-0 text-ink-4" />
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                </div>
              )}

              {(() => {
                const items: { m: Message; lv?: LiveState }[] = messages.map((m) => ({ m }));
                if (live) {
                  items.push({
                    m: { id: live.id, role: "assistant", parts: live.parts as any, metadata: live.metadata },
                    lv: live,
                  });
                }
                return items.map(({ m, lv }) => {
                  if (m.role === "user") {
                    const versions = branches[m.id];
                    const idx = versions ? versions.indexOf(m.id) : -1;
                    return (
                      <UserMessage
                        key={m.id}
                        message={m}
                        versions={versions}
                        versionIndex={idx}
                        disabled={sending}
                        onEdit={handleEditMessage}
                        onSwitchVersion={(target) => handleSwitchVersion(m.id, target)}
                      />
                    );
                  }
                  return (
                    <AssistantMessage
                      key={m.id}
                      message={m}
                      streaming={lv ? !!(lv.streaming && !lv.error) : undefined}
                      errorMessage={lv ? lv.error : undefined}
                      onAnchor={handleAnchor}
                      onOpenPage={(node, siblings) => openPageAt(node, siblings, m.id)}
                    />
                  );
                });
              })()}
            </div>
          </div>
          {longShot && (
            <div className="mx-auto flex w-full max-w-[48rem] justify-center px-4 pb-[calc(env(safe-area-inset-bottom,0px)_+_2rem)] pt-2 sm:px-6">
              <button
                type="button"
                className="min-h-10 min-w-24 rounded-[10px] bg-sunken px-4 text-[14px] text-ink hover:bg-selected"
                onClick={() => setLongShotStore(null)}
              >
                完成
              </button>
            </div>
          )}
        </div>

        {!atBottom && (
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            className="xz-longshot-hide absolute bottom-3 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-canvas/90 px-3.5 py-2 text-[13.5px] text-ink-2 shadow-float backdrop-blur-md"
          >
            <IconArrowDown size={15} /> 回到底部
          </button>
        )}

        {errorBanner && (
          <div className="xz-longshot-hide mx-auto w-full max-w-[48rem] px-4 sm:px-6">
            <div role="alert" className="mb-1 flex items-center gap-2 rounded-2xl bg-danger-soft px-4 py-3 text-[14.5px] text-danger-text">
              <span className="min-w-0 flex-1 break-words">{errorBanner}</span>
              <button type="button" aria-label="关闭提示" onClick={() => setErrorBanner(null)} className="flex size-8 items-center justify-center rounded-lg hover:bg-danger-line/40">
                <IconX size={15} />
              </button>
            </div>
          </div>
        )}

        {/* drag & drop overlay */}
        {dragOver && (
          <div
            className="pop-in absolute inset-2 z-30 flex items-center justify-center rounded-3xl border-2 border-dashed bg-accent-soft/85 text-[16px] font-medium text-accent-text backdrop-blur-sm"
            style={{ borderColor: "var(--accent-line)" }}
          >
            松开即可添加附件
          </div>
        )}

        <div ref={composerWrapRef} className="shrink-0">
          <Composer
            text={text}
            setText={setText}
            textareaRef={textareaRef}
            files={files}
            onAddFiles={addFiles}
            onRemoveFile={(id) => setFilesBoth(filesRef.current.filter((f) => f.id !== id))}
            onRetryFile={retryFile}
            quotes={quotes}
            onUpdateQuote={(key, patch) => setQuotes((prev) => prev.map((q) => (q.key === key ? { ...q, ...patch } : q)))}
            onRemoveQuote={(key) => setQuotes((prev) => prev.filter((q) => q.key !== key))}
            intent={intent}
            onClearIntent={() => setIntent(null)}
            sending={sending}
            stopping={stopping}
            canSend={canSend}
            hasUploading={hasUploading}
            onSend={handleComposerSend}
            onStop={handleStop}
            models={models}
            modelId={modelId}
            effortId={effortId}
            policy={policy}
            onModelChange={changeModel}
            onEffortChange={changeEffort}
            webSearch={webSearch}
            onToggleWebSearch={toggleWebSearch}
            onOpenSidebar={() => setUi({ mobileSidebarOpen: true })}
            pendingSteers={pendingSteers}
            onDropSteer={(id) => setSteersBoth(pendingSteersRef.current.filter((s) => s.id !== id))}
            onOpenManual={() => setUi({ manualOpen: true, manualTab: 0, manualVisitor: false })}
            onOpenFiles={() => setUi({ filesOpen: true })}
            longShot={longShot}
            onToggleLongShot={() => setLongShotStore(longShot ? null : loadedChatId)}
            canLongShot={!isEmpty}
            mentions={mentions}
            setMentions={setMentions}
            chatCandidates={mentionCandidates}
          />
        </div>
        {centered && <div className="flex-1" aria-hidden="true" />}
      </div>

      {/* selection toolbar */}
      <SelectionToolbar containerRef={transcriptRef} onQuote={handleQuoteFromSelection} onHighlight={handleHighlightFromSelection} />

      {/* page dialog */}
      <PageDialog
        stack={pageStack}
        onPop={() => setPageStack((s) => s.slice(0, -1))}
        onClose={() => setPageStack([])}
        onSwitchSibling={(index) =>
          setPageStack((s) => {
            if (!s.length) return s;
            const top = s[s.length - 1];
            const node = top.siblings[index];
            if (!node) return s;
            return [...s.slice(0, -1), { ...top, node, index }];
          })
        }
        onPushNested={(child, siblings) =>
          setPageStack((s) => {
            const top = s[s.length - 1];
            if (!top) return s;
            return [...s, { node: child, siblings, index: Math.max(0, siblings.indexOf(child)), messageId: top.messageId }];
          })
        }
        onAnchor={handleAnchor}
        onLongShot={() => {
          setLongShotStore(loadedChatId);
          setPageStack([]);
        }}
      />

      {shareOpen && loadedChatId && (
        <ShareDialog chat={{ id: loadedChatId, title: chatTitle || "新对话" }} onClose={() => setShareOpen(false)} />
      )}
      <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} />
      <ToastHost />
    </div>
  );
}
