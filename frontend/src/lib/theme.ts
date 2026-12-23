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

let switching = false;

/**
 * 从点击位置以圆形扩散切换主题。
 * 用 View Transitions 快照（扩散区域显示真实的新主题页面，而不是纯色遮罩）。
 * 不直接动画 clip-path：Chromium 会把它提升到合成器，遇到 backdrop-filter 等触发
 * pre-paint fallback 时动画会视觉卡在中途（时间线照走，稍后才整页切换）。
 * 改为动画 @property 注册的 --xz-vt-r，由主线程逐帧重算 clip-path。
 */
export function toggleTheme(event?: { clientX: number; clientY: number }): void {
  const next: Theme = currentTheme() === "dark" ? "light" : "dark";
  const doc = document as any;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!doc.startViewTransition || reduce || switching) {
    applyTheme(next);
    return;
  }

  const root = document.documentElement;
  const x = event ? event.clientX : window.innerWidth - 40;
  const y = event ? event.clientY : 24;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const r = Math.hypot(Math.max(x, w - x), Math.max(y, h - y));
  // circle() 的百分比半径以 sqrt(w²+h²)/√2 为基准，at 的百分比分别相对宽、高
  const rPct = (r / (Math.hypot(w, h) / Math.SQRT2)) * 100;
  root.style.setProperty("--xz-vt-x", `${((x / w) * 100).toFixed(3)}%`);
  root.style.setProperty("--xz-vt-y", `${((y / h) * 100).toFixed(3)}%`);

  switching = true;
  let done = false;
  let guard = 0;
  const cleanup = () => {
    if (done) return;
    done = true;
    switching = false;
    window.clearTimeout(guard);
    root.style.removeProperty("--xz-vt-x");
    root.style.removeProperty("--xz-vt-y");
  };

  let transition: any;
  try {
    transition = doc.startViewTransition(() => applyTheme(next));
  } catch {
    switching = false;
    root.style.removeProperty("--xz-vt-x");
    root.style.removeProperty("--xz-vt-y");
    applyTheme(next);
    return;
  }

  // 兜底：动画若被跳过/中断，也必须让快照层退出，不能把页面盖死
  guard = window.setTimeout(() => {
    if (done) return;
    try {
      transition.skipTransition();
    } catch {}
    cleanup();
  }, 1000);

  transition.ready
    .then(() => {
      root.animate(
        { "--xz-vt-r": ["0%", `${rPct.toFixed(3)}%`] } as any,
        {
          duration: 520,
          easing: "cubic-bezier(0.16, 1, 0.3, 1)",
          fill: "forwards",
          pseudoElement: "::view-transition-new(root)",
        } as any
      );
    })
    .catch(() => {});
  transition.finished.then(cleanup, cleanup);
}
