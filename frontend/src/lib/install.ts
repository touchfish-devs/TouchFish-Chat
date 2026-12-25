import { useSyncExternalStore } from "react";

export type InstallWay = "installed" | "prompt" | "oppo" | "inapp" | "ios" | "menu";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installedFlag = false;
let initialized = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

export function initInstall(): void {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    installedFlag = true;
    emit();
  });
}

export function isStandalone(): boolean {
  if (installedFlag) return true;
  try {
    if (window.matchMedia?.("(display-mode: standalone)").matches) return true;
  } catch {}
  return (navigator as any).standalone === true;
}

export function getInstallWay(): InstallWay {
  if (isStandalone()) return "installed";
  if (deferredPrompt) return "prompt";
  const ua = navigator.userAgent || "";
  if (/HeyTapBrowser|OppoBrowser/i.test(ua)) return "oppo";
  if (/MicroMessenger|QQ\/|Weibo|DingTalk/i.test(ua) || /; wv\)/.test(ua)) return "inapp";
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  return "menu";
}

export async function promptInstall(): Promise<boolean> {
  const ev = deferredPrompt;
  if (!ev) return false;
  deferredPrompt = null;
  emit();
  try {
    await ev.prompt();
    const choice = await ev.userChoice;
    return choice?.outcome === "accepted";
  } catch {
    return false;
  }
}

export function useInstallWay(): InstallWay {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => getInstallWay(),
    () => "menu"
  );
}
