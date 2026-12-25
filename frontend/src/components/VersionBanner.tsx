import { useEffect, useState } from "react";
import { checkForNewVersion } from "../lib/version";
import { IconRefresh, IconX } from "./icons";

const POLL_INTERVAL = 10 * 60 * 1000;
const MIN_CHECK_GAP = 60 * 1000;

export function VersionBanner() {
  const [version, setVersion] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    let last = Date.now();
    const check = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < MIN_CHECK_GAP) return;
      last = Date.now();
      checkForNewVersion().then((v) => {
        if (v) setVersion(v);
      });
    };
    const timer = window.setInterval(check, POLL_INTERVAL);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
    };
  }, []);

  if (!version || version === dismissed) return null;

  const refresh = () => {
    if (!confirm && [...document.querySelectorAll("textarea")].some((el) => el.value.trim() !== "")) {
      setConfirm(true);
      return;
    }
    location.reload();
  };

  return (
    <div className="pointer-events-none fixed inset-x-0 top-[max(0.75rem,var(--safe-top))] z-[85] flex flex-col items-center px-4">
      <div
        role="status"
        className="pop-in pointer-events-auto flex max-w-[min(32rem,100%)] items-center gap-1 rounded-xl bg-solid text-[15px] leading-snug text-on-solid shadow-pop [--pop-y:-8px]"
      >
        <button
          type="button"
          onClick={refresh}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-xl py-3 pl-4 text-left font-medium underline-offset-2 hover:underline"
        >
          <IconRefresh size={18} className="shrink-0" />
          {confirm ? "刷新会清空未发送的内容，再点一次确认" : "有更新，点此刷新"}
        </button>
        <button
          type="button"
          onClick={() => {
            setDismissed(version);
            setConfirm(false);
          }}
          aria-label="关闭提示"
          className="mr-3 shrink-0 rounded p-0.5 opacity-70 hover:opacity-100"
        >
          <IconX size={16} />
        </button>
      </div>
    </div>
  );
}
