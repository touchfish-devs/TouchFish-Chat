import { useEffect, useState } from "react";

export type Route =
  | { name: "home" }
  | { name: "chat"; chatId: string }
  | { name: "notebook"; noteId?: string }
  | { name: "memory"; deck?: string }
  | { name: "cards"; deck?: string }
  | { name: "admin" }
  | { name: "share"; shareId: string }
  | { name: "notfound" };

export function parseRoute(full: string): Route {
  let url: URL;
  try {
    url = new URL(full, window.location.origin);
  } catch {
    return { name: "notfound" };
  }
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return { name: "home" };
  let m = path.match(/^\/c\/([^/]+)$/);
  if (m) return { name: "chat", chatId: decodeURIComponent(m[1]) };
  m = path.match(/^\/s\/([^/]+)$/);
  if (m) return { name: "share", shareId: decodeURIComponent(m[1]) };
  if (path === "/notebook" || path === "/marks") {
    return { name: "notebook", noteId: url.searchParams.get("note") || undefined };
  }
  if (path === "/memory") return { name: "memory", deck: url.searchParams.get("deck") || undefined };
  if (path === "/memory/cards") return { name: "cards", deck: url.searchParams.get("deck") || undefined };
  if (path === "/admin") return { name: "admin" };
  return { name: "notfound" };
}

export function navigate(to: string, opts: { replace?: boolean } = {}): void {
  if (opts.replace) window.history.replaceState(null, "", to);
  else window.history.pushState(null, "", to);
  window.dispatchEvent(new Event("xz:navigate"));
}

export function useRoute(): Route {
  const [full, setFull] = useState(() => window.location.pathname + window.location.search);
  useEffect(() => {
    const onChange = () => setFull(window.location.pathname + window.location.search);
    window.addEventListener("popstate", onChange);
    window.addEventListener("xz:navigate", onChange);
    return () => {
      window.removeEventListener("popstate", onChange);
      window.removeEventListener("xz:navigate", onChange);
    };
  }, []);
  return parseRoute(full);
}

export function chatPath(id: string): string {
  return `/c/${encodeURIComponent(id)}`;
}

export function sharePath(id: string): string {
  return `/s/${encodeURIComponent(id)}`;
}
