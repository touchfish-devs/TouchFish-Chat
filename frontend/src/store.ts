import { create } from "zustand";
import { api } from "./api/client";
import type { Chat, Group, ModelInfo, ModePolicy, SiteInfo, Tag, User } from "./types";

export interface ToastItem {
  id: number;
  text: string;
  action?: { label: string; onClick: () => void };
  danger?: boolean;
}

interface ToastState {
  toasts: ToastItem[];
  push: (text: string, opts?: { action?: ToastItem["action"]; danger?: boolean; ms?: number }) => void;
  dismiss: (id: number) => void;
}

let toastSeq = 1;
export const useToast = create<ToastState>((set, get) => ({
  toasts: [],
  push: (text, opts = {}) => {
    const id = toastSeq++;
    set({ toasts: [...get().toasts, { id, text, action: opts.action, danger: opts.danger }] });
    window.setTimeout(() => {
      set({ toasts: get().toasts.filter((t) => t.id !== id) });
    }, opts.ms ?? 3600);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

export function toast(text: string, opts?: { action?: ToastItem["action"]; danger?: boolean; ms?: number }): void {
  useToast.getState().push(text, opts);
}

export interface ComposerInject {
  seq: number;
  kind: "text" | "quote" | "card";
  payload: any;
}

interface AppState {
  user: User | null;
  authLoaded: boolean;
  models: ModelInfo[];
  modes: Record<string, ModePolicy>;
  chats: Chat[];
  groups: Group[];
  dirLoaded: boolean;
  memory: { due: number; total: number; highlights: number; notes: number; tags: Tag[] };
  notices: { notices: any[]; unread: number };
  composerInject: ComposerInject | null;
  manualOpen: boolean;
  manualVisitor: boolean;
  manualTab: number;
  filesOpen: boolean;
  billingOpen: boolean;
  rechargeOpen: boolean;
  termsOpen: boolean;
  accountOpen: boolean;
  noticesOpen: boolean;
  usageTarget: { chatId: string; title?: string } | null;
  mobileSidebarOpen: boolean;
  sidebarCollapsed: boolean;
  longShotChatId: string | null;
  site: SiteInfo | null;
  loadSite: () => Promise<void>;
  bootstrap: () => Promise<void>;
  refreshUser: () => Promise<User | null>;
  refreshModels: () => Promise<void>;
  loadChats: () => Promise<void>;
  loadMemorySummary: () => Promise<void>;
  loadNotices: () => Promise<void>;
  setUser: (u: User | null) => void;
  logout: () => Promise<void>;
  upsertChat: (c: Partial<Chat> & { id: string }) => void;
  removeChatLocal: (id: string) => void;
  injectComposer: (kind: ComposerInject["kind"], payload: any) => void;
  openManual: (opts?: { tab?: number; visitor?: boolean }) => void;
  closeManual: () => void;
  setManualTab: (tab: number) => void;
  setUi: (patch: Partial<AppState>) => void;
  setSidebarCollapsed: (v: boolean) => void;
  setLongShot: (chatId: string | null) => void;
}

const initialCollapsed = (() => {
  try {
    return localStorage.getItem("study-agent:sidebar-away") === "1";
  } catch {
    return false;
  }
})();

const cachedSite = (() => {
  try {
    const raw = localStorage.getItem("xz-site-cache");
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed.brandName === "string" && parsed.manual && Array.isArray(parsed.manual.tabs)) {
      return parsed as SiteInfo;
    }
  } catch {}
  return null;
})();

const DEFAULT_FAVICON = "/favicon.svg?v=3";
const DEFAULT_APPLE_ICON = "/apple-touch-icon.png?v=3";

function applyFavicon(iconUrl: string): void {
  try {
    let link = document.querySelector('link[data-xz-favicon]') as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      link.setAttribute("data-xz-favicon", "");
      document.head.appendChild(link);
    }
    link.href = iconUrl || DEFAULT_FAVICON;
    const href = iconUrl || DEFAULT_APPLE_ICON;
    document.querySelectorAll('link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]').forEach((el) => {
      (el as HTMLLinkElement).href = href;
    });
    let shortcut = document.querySelector('link[rel="shortcut icon"]') as HTMLLinkElement | null;
    if (!shortcut) {
      shortcut = document.createElement("link");
      shortcut.rel = "shortcut icon";
      document.head.appendChild(shortcut);
    }
    shortcut.href = iconUrl || DEFAULT_FAVICON;
  } catch {}
}
if (cachedSite) applyFavicon(cachedSite.brandIconUrl || "");

export const useApp = create<AppState>((set, get) => ({
  user: null,
  authLoaded: false,
  models: [],
  modes: {},
  chats: [],
  groups: [],
  dirLoaded: false,
  memory: { due: 0, total: 0, highlights: 0, notes: 0, tags: [] },
  notices: { notices: [], unread: 0 },
  composerInject: null,
  manualOpen: false,
  manualVisitor: false,
  manualTab: 0,
  filesOpen: false,
  billingOpen: false,
  rechargeOpen: false,
  termsOpen: false,
  accountOpen: false,
  noticesOpen: false,
  usageTarget: null,
  mobileSidebarOpen: false,
  sidebarCollapsed: initialCollapsed,
  longShotChatId: null,
  site: cachedSite,

  loadSite: async () => {
    try {
      const site = await api<SiteInfo>("/api/site");
      set({ site });
      applyFavicon(site.brandIconUrl || "");
      try {
        localStorage.setItem("xz-site-cache", JSON.stringify(site));
      } catch {}
    } catch {}
  },

  bootstrap: async () => {
    await get().loadSite();
    let user: User | null = null;
    try {
      user = await api<User>("/auth/me");
    } catch {
      user = null;
    }
    set({ user, authLoaded: true });
    if (user) {
      await Promise.all([
        get().refreshModels().catch(() => {}),
        get().loadChats().catch(() => {}),
        get().loadMemorySummary().catch(() => {}),
        get().loadNotices().catch(() => {}),
      ]);
    }
  },

  refreshUser: async () => {
    try {
      const user = await api<User>("/auth/me");
      set({ user, authLoaded: true });
      return user;
    } catch {
      set({ user: null, authLoaded: true });
      return null;
    }
  },

  refreshModels: async () => {
    const data = await api<{ models: ModelInfo[]; modes: Record<string, ModePolicy> }>("/api/models");
    set({ models: data.models || [], modes: data.modes || {} });
  },

  loadChats: async () => {
    const data = await api<{ chats: Chat[]; groups: Group[] }>("/api/chats");
    set({ chats: data.chats || [], groups: data.groups || [], dirLoaded: true });
  },

  loadMemorySummary: async () => {
    const data = await api<any>("/api/memory/summary");
    set({ memory: { due: data.due || 0, total: data.total || 0, highlights: data.highlights || 0, notes: data.notes || 0, tags: data.tags || [] } });
  },

  loadNotices: async () => {
    const data = await api<{ notices: any[]; unread: number }>("/api/notices");
    set({ notices: data });
  },

  setUser: (u) => set({ user: u }),

  logout: async () => {
    try {
      await api("/auth/logout", { method: "POST" });
    } catch {}
    set({ user: null, chats: [], groups: [], dirLoaded: false, models: [], modes: {}, longShotChatId: null });
  },

  upsertChat: (c) => {
    const chats = get().chats;
    const idx = chats.findIndex((x) => x.id === c.id);
    if (idx >= 0) {
      const next = chats.slice();
      next[idx] = { ...next[idx], ...c };
      next.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      set({ chats: next });
    } else {
      const next = [{ ...(c as Chat), title: c.title || "", mode: c.mode || "general", createdAt: c.createdAt || Date.now(), updatedAt: c.updatedAt || Date.now() }, ...chats];
      next.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      set({ chats: next });
    }
  },

  removeChatLocal: (id) => set({ chats: get().chats.filter((c) => c.id !== id) }),

  injectComposer: (kind, payload) => set({ composerInject: { seq: Date.now() + Math.random(), kind, payload } }),

  openManual: (opts = {}) => set({ manualOpen: true, manualTab: opts.tab ?? 0, manualVisitor: !!opts.visitor }),
  closeManual: () => set({ manualOpen: false }),
  setManualTab: (tab) => set({ manualTab: tab }),
  setUi: (patch) => set(patch as any),
  setSidebarCollapsed: (v) => {
    try {
      localStorage.setItem("study-agent:sidebar-away", v ? "1" : "0");
    } catch {}
    set({ sidebarCollapsed: v });
  },
  setLongShot: (chatId) => set({ longShotChatId: chatId }),
}));
