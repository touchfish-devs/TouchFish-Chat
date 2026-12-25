import { useEffect, useState } from "react";
import { api } from "./api/client";
import { AccountModal, NoticesDialog } from "./components/AccountModal";
import { BillingModal, ChatUsageModal } from "./components/BillingModal";
import { ChatPane } from "./components/chat/ChatPane";
import { FilesPanel } from "./components/FilesPanel";
import { MarkdownHtml } from "./components/AssistantBlocks";
import { Logo } from "./components/Logo";
import { IconBell } from "./components/icons";
import { ManualDialog } from "./components/ManualDialog";
import { RechargeModal } from "./components/RechargeModal";
import { TermsDialog } from "./components/TermsDialog";
import { SidebarNav } from "./components/Sidebar";
import { LightboxHost, Spinner, ToastHost } from "./components/ui";
import { VersionBanner } from "./components/VersionBanner";
import { cls } from "./lib/format";
import { navigate, useRoute } from "./lib/router";
import { AdminPage } from "./pages/AdminPage";
import { LoginPage } from "./pages/LoginPage";
import { AllCardsPage, MemoryReviewPage } from "./pages/MemoryPage";
import { NotebookPage } from "./pages/NotebookPage";
import { SharedPage } from "./pages/SharedPage";
import { useApp } from "./store";

function NoticeBanner() {
  const notices = useApp((s) => s.notices.notices);
  const loadNotices = useApp((s) => s.loadNotices);
  const setUi = useApp((s) => s.setUi);
  const [busy, setBusy] = useState(false);
  const unread = (notices || []).filter((n: any) => !n.read);
  if (!unread.length) return null;
  const n = unread[0];
  const dismiss = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api("/api/notices/read", { body: { upTo: n.id } });
      await loadNotices();
    } catch {}
    setBusy(false);
  };
  return (
    <div className="xz-longshot-hide shrink-0 px-3 pt-2 sm:px-6">
      <div className="mx-auto flex w-full max-w-[68rem] items-start gap-2.5 rounded-2xl bg-warn-soft px-4 py-2.5 text-warn-text">
        <IconBell size={18} className="mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <button type="button" className="text-left" onClick={() => setUi({ noticesOpen: true })} title="查看全部通知">
            <span className="text-[15px] font-semibold text-ink">公告 · {n.title}</span>
            {unread.length > 1 && <span className="ml-2 text-[12.5px] text-ink-3">还有 {unread.length - 1} 条未读</span>}
          </button>
          <div className="mt-0.5 max-h-24 overflow-y-auto scroll-thin text-[14px] leading-relaxed">
            <MarkdownHtml text={n.body} className="text-[14px]" />
          </div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={dismiss}
          className="min-h-9 shrink-0 rounded-[10px] bg-accent px-3.5 text-[13.5px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60"
        >
          知道了
        </button>
      </div>
    </div>
  );
}

export function App() {
  const authLoaded = useApp((s) => s.authLoaded);
  const user = useApp((s) => s.user);
  const site = useApp((s) => s.site);
  const bootstrap = useApp((s) => s.bootstrap);
  const route = useRoute();

  useEffect(() => {
    document.title = site?.brandName || "TF AI";
  }, [site?.brandName]);
  const sidebarCollapsed = useApp((s) => s.sidebarCollapsed);
  const mobileSidebarOpen = useApp((s) => s.mobileSidebarOpen);
  const setUi = useApp((s) => s.setUi);
  const longShotChatId = useApp((s) => s.longShotChatId);
  const longShot = route.name === "chat" && longShotChatId === route.chatId;

  useEffect(() => {
    if (!longShotChatId) return;
    if (route.name !== "chat" || route.chatId !== longShotChatId) useApp.getState().setLongShot(null);
  }, [longShotChatId, route.name, route.name === "chat" ? route.chatId : ""]);

  useEffect(() => {
    bootstrap();
  }, []);

  useEffect(() => {
    if (route.name === "notfound" && authLoaded && user) navigate("/", { replace: true });
  }, [route.name, authLoaded, user]);

  useEffect(() => {
    if (!user) return;
    const refresh = () => useApp.getState().loadNotices().catch(() => {});
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [user?.username]);

  if (!authLoaded) {
    return (
      <div className="flex h-dvh items-center justify-center bg-canvas text-ink-2">
        <div className="flex flex-col items-center gap-3">
          <Logo size={40} thinking />
          <Spinner size={18} />
        </div>
      </div>
    );
  }

  // shared conversation page is public (read-only); logged-in users can fork it from there
  if (route.name === "share") {
    return <SharedPage shareId={route.shareId} />;
  }

  if (!user) {
    return (
      <>
        <LoginPage />
        <ManualDialog />
        <TermsDialog />
        <LightboxHost />
        <VersionBanner />
        <ToastHost />
      </>
    );
  }

  return (
    <div
      className={cls("group/shell flex bg-canvas", longShot ? "min-h-dvh overflow-x-clip" : "h-dvh overflow-clip")}
      data-collapsed={sidebarCollapsed ? "" : undefined}
    >
      {/* desktop sidebar */}
      {!longShot && (
        <aside
          className={cls("xz-sidebar relative hidden shrink-0 md:block", sidebarCollapsed && "overflow-hidden")}
          style={{ width: sidebarCollapsed ? 0 : 288 }}
          aria-hidden={sidebarCollapsed}
        >
          <div
            className="absolute inset-y-0 left-0 z-10 h-full w-[288px]"
            style={{
              transform: sidebarCollapsed ? "translateX(-100%)" : "none",
              transition: "transform .24s cubic-bezier(.16,1,.3,1)",
            }}
          >
            <SidebarNav />
          </div>
        </aside>
      )}

      {/* main */}
      <main className="relative flex min-w-0 flex-1 flex-col bg-canvas">
        <NoticeBanner />
        {(route.name === "home" || route.name === "chat" || route.name === "notfound") && (
          <ChatPane routeChatId={route.name === "chat" ? route.chatId : null} />
        )}
        {route.name === "notebook" && <NotebookPage />}
        {route.name === "memory" && <MemoryReviewPage deckParam={route.deck} />}
        {route.name === "cards" && <AllCardsPage deckParam={route.deck} />}
        {route.name === "admin" && <AdminPage />}
      </main>

      {/* mobile drawer */}
      {mobileSidebarOpen && !longShot && (
        <div className="md:hidden">
          <div className="xz-drawer-backdrop" onClick={() => setUi({ mobileSidebarOpen: false })} />
          <div className="xz-drawer-panel">
            <SidebarNav inDrawer onCloseDrawer={() => setUi({ mobileSidebarOpen: false })} />
          </div>
        </div>
      )}

      <ManualDialog />
      <FilesPanel />
      <BillingModal />
      <RechargeModal />
      <TermsDialog />
      <ChatUsageModal />
      <AccountModal />
      <NoticesDialog />
      <LightboxHost />
      <VersionBanner />
      <ToastHost />
    </div>
  );
}
