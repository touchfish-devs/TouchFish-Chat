import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { chatPath, navigate, sharePath } from "../lib/router";
import { fmtDateTime } from "../lib/format";
import { parseBlocks, type BlockNode } from "../lib/blocks";
import { toast, useApp } from "../store";
import type { Message } from "../types";
import { AssistantMessage } from "../components/chat/AssistantMessage";
import { UserMessage } from "../components/chat/UserMessage";
import { PageDialog, type PageNode, type PageStackEntry } from "../components/chat/PageDialog";
import { Logo } from "../components/Logo";
import { LightboxHost, Spinner, ToastHost } from "../components/ui";
import { IconArrowLeft } from "../components/icons";

interface ShareData {
  id: string;
  title: string;
  allowFork: boolean;
  createdAt: number;
  expiresAt: number | null;
  messages: Message[];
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

export function SharedPage({ shareId }: { shareId: string }) {
  const user = useApp((s) => s.user);
  const brandName = useApp((s) => s.site?.brandName || "TF AI");
  const [data, setData] = useState<ShareData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [forking, setForking] = useState(false);
  const [pageStack, setPageStack] = useState<PageStackEntry[]>([]);
  const transcriptRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // standalone page scrolls the document; allow touch panning (app.css locks html to pinch-zoom)
    document.documentElement.dataset.login = "";
    return () => {
      delete document.documentElement.dataset.login;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);
    setPageStack([]);
    api<ShareData>(`/api/shares/${encodeURIComponent(shareId)}`)
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || "加载分享失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [shareId]);

  useEffect(() => {
    if (!data) return;
    document.title = `${data.title} · ${brandName}`;
  }, [data, brandName]);

  // point file URLs inside the shared page at the share-scoped raw endpoint (works without login)
  const rewriteFiles = () => {
    document.querySelectorAll('img[src^="/api/files/raw"], a[href^="/api/files/raw"]').forEach((el) => {
      for (const attr of ["src", "href"]) {
        const v = el.getAttribute(attr);
        if (v && v.startsWith("/api/files/raw?") && !/[?&]share=/.test(v)) {
          el.setAttribute(attr, `${v}&share=${encodeURIComponent(shareId)}`);
        }
      }
    });
  };
  useEffect(() => {
    if (!data) return;
    rewriteFiles();
    const t = window.setTimeout(rewriteFiles, 80);
    return () => window.clearTimeout(t);
  }, [data, pageStack, shareId]);

  const openPageAt = (node: PageNode, siblings: PageNode[], messageId: string) => {
    setPageStack([{ node, siblings, index: Math.max(0, siblings.indexOf(node)), messageId }]);
  };

  const handleAnchor = (anchor: string, _label: string) => {
    if (!data) return;
    const pools: { nodes: BlockNode[]; messageId: string }[] = [];
    if (pageStack.length) {
      const top = pageStack[pageStack.length - 1];
      pools.push({ nodes: top.node.children, messageId: top.messageId });
    }
    for (const m of data.messages) {
      if (m.role !== "assistant") continue;
      pools.push({ nodes: parseBlocks(textOfAssistantParts(m.parts || [])).nodes, messageId: m.id });
    }
    for (const pool of pools) {
      const found = findPageByAnchor(pool.nodes, anchor);
      if (found) {
        setPageStack([
          { node: found.node, siblings: found.siblings, index: Math.max(0, found.siblings.indexOf(found.node)), messageId: pool.messageId },
        ]);
        return;
      }
    }
    toast("这个页面没有包含在分享内容中");
  };

  const fork = async () => {
    if (!data || forking) return;
    if (!user) {
      navigate(`/?next=${encodeURIComponent(sharePath(shareId))}`);
      return;
    }
    setForking(true);
    try {
      const res = await api<{ chatId: string }>(`/api/shares/${encodeURIComponent(shareId)}/fork`, { method: "POST", body: {} });
      await useApp.getState().loadChats().catch(() => {});
      toast("已导入到你的对话，可以继续提问");
      navigate(chatPath(res.chatId));
    } catch (e: any) {
      toast(e?.message || "导入失败", { danger: true });
    } finally {
      setForking(false);
    }
  };

  return (
    <div className="xz-login-bg min-h-dvh w-full">
      <div className="mx-auto flex min-h-dvh w-full max-w-[52rem] flex-col px-4 sm:px-6">
        <header className="flex flex-wrap items-center gap-2 py-4">
          <button
            type="button"
            onClick={() => navigate(user ? "/" : "/")}
            className="inline-flex items-center gap-2 rounded-lg px-1 py-1 text-ink hover:bg-wash"
            title={user ? "返回我的对话" : "返回首页"}
          >
            <Logo size={26} />
            <span className="text-[16px] font-semibold">{brandName}</span>
          </button>
          <span className="rounded-full bg-panel px-2 py-0.5 text-[12.5px] text-ink-3">分享的对话</span>
          <span className="ml-auto flex items-center gap-2">
            {user && (
              <button
                type="button"
                onClick={() => navigate("/")}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-[10px] bg-sunken px-3 text-[14px] text-ink hover:bg-selected"
              >
                <IconArrowLeft size={15} /> 返回我的对话
              </button>
            )}
            {data?.allowFork ? (
              <button
                type="button"
                disabled={forking}
                onClick={fork}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-[10px] bg-accent px-3.5 text-[14px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60"
              >
                {forking ? <Spinner size={14} /> : null}
                {user ? "导入到我的对话并继续" : "登录后导入并继续"}
              </button>
            ) : data ? (
              <span className="text-[13px] text-ink-3">该分享未开启继续对话</span>
            ) : null}
          </span>
        </header>

        <main className="flex min-h-0 flex-1 flex-col">
          {loading ? (
            <div className="flex justify-center py-16 text-ink-3">
              <Spinner size={22} />
            </div>
          ) : error ? (
            <div className="mx-auto mt-10 flex max-w-md flex-col items-center gap-3 rounded-2xl bg-panel px-6 py-8 text-center">
              <p className="text-[15px] text-ink-2">{error}</p>
              <button type="button" onClick={() => navigate("/")} className="min-h-10 rounded-[10px] bg-accent px-4 text-[14.5px] text-on-accent">
                返回首页
              </button>
            </div>
          ) : data ? (
            <div className="flex flex-col gap-6 pb-16">
              <div>
                <h1 className="text-[22px] font-semibold tracking-tight text-ink">{data.title}</h1>
                <p className="mt-1 text-[13px] text-ink-3">
                  只读分享 · 生成于 {fmtDateTime(data.createdAt)} · {data.expiresAt != null ? `有效期至 ${fmtDateTime(data.expiresAt)}` : "永久有效"} · 内容为分享时的快照
                </p>
              </div>
              <div ref={transcriptRef} className="flex flex-col gap-9">
                {data.messages.map((m) =>
                  m.role === "user" ? (
                    <UserMessage key={m.id} message={m} disabled />
                  ) : (
                    <AssistantMessage
                      key={m.id}
                      message={m}
                      readOnly
                      onAnchor={handleAnchor}
                      onOpenPage={(node, siblings) => openPageAt(node as PageNode, siblings as PageNode[], m.id)}
                    />
                  )
                )}
              </div>
              <div className="rounded-2xl bg-panel px-4 py-3 text-[13.5px] leading-relaxed text-ink-3">
                {data.allowFork
                  ? user
                    ? "想接着追问？点右上角「导入到我的对话并继续」，会在你的账号下创建一份副本。"
                    : "想接着追问？登录或注册后可以导入一份副本到自己名下继续对话。"
                  : "该分享未开启继续对话，仅可查看。"}
                <span className="mt-1 block text-[13px] text-ink-3">未登录时，每个 IP 每天最多下载 10 MB 分享文件。</span>
              </div>
            </div>
          ) : null}
        </main>
      </div>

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
      />
      <LightboxHost />
      <ToastHost />
    </div>
  );
}
