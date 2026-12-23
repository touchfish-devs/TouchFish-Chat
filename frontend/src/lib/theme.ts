import { useEffect, useState } from "react";

export type Theme = "light" | "dark";

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function useThemeValue(): Theme {
  const [theme, setTheme] = useState<Theme>(currentTheme());
  useEffect(() => {
    const on = () => setTheme(currentTheme());
    window.addEventListener("xz:theme", on);
    return () => window.removeEventListener("xz:theme", on);
  }, []);
  return theme;
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem("theme", theme);
  } catch {}
  window.dispatchEvent(new Event("xz:theme"));
}

/**
 * 从点击位置以圆形扩散覆盖整页切换主题。
 * 不使用 View Transitions API：部分浏览器里快照会停在半页约 1 秒后才整页切换。
 * 做法：先读下一主题的 --canvas 颜色，用一个全屏覆盖层以该颜色从点击点扩散到覆盖全屏，
 * 覆盖完成后再切换主题并淡出覆盖层（颜色一致，过渡无缝）。
 */
export function toggleTheme(event?: { clientX: number; clientY: number }): void {
  const next: Theme = currentTheme() === "dark" ? "light" : "dark";
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) {
    applyTheme(next);
    return;
  }
  const root = document.documentElement;
  const x = event ? event.clientX : window.innerWidth - 40;
  const y = event ? event.clientY : 24;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const r = Math.hypot(Math.max(x, w - x), Math.max(y, h - y));

  // 同步读取下一主题的 canvas 背景色（在同一个任务内还原，不会产生可见闪烁）
  const prev = root.dataset.theme;
  root.dataset.theme = next;
  let nextBg = "";
  try {
    nextBg = getComputedStyle(root).getPropertyValue("--canvas").trim();
  } catch {}
  if (prev === undefined) delete root.dataset.theme;
  else root.dataset.theme = prev;

  if (!nextBg) {
    applyTheme(next);
    return;
  }

  const overlay = document.createElement("div");
  overlay.setAttribute("aria-hidden", "true");
  overlay.style.cssText = [
    "position:fixed",
    "inset:0",
    "z-index:2147483647",
    "pointer-events:none",
    `background:${nextBg}`,
    `clip-path:circle(0px at ${x}px ${y}px)`,
    "will-change:clip-path,opacity",
  ].join(";");
  document.body.appendChild(overlay);

  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    applyTheme(next);
    try {
      const fade = overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: "ease-out", fill: "forwards" });
      fade.finished.then(() => overlay.remove(), () => overlay.remove());
    } catch {
      overlay.remove();
    }
  };

  try {
    const anim = overlay.animate(
      [
        { clipPath: `circle(0px at ${x}px ${y}px)` },
        { clipPath: `circle(${r}px at ${x}px ${y}px)` },
      ],
      { duration: 520, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "forwards" }
    );
    anim.finished.then(finish, finish);
    // 兜底：动画被系统暂停/中断时也能完成切换
    window.setTimeout(finish, 900);
  } catch {
    finish();
  }
}
