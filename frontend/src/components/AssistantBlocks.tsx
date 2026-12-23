import { useEffect, useMemo, useRef, useState } from "react";
import SmilesDrawerPkg from "smiles-drawer";
import { fileUrl } from "../api/client";
import { parseSmilesRoute, type BlockNode } from "../lib/blocks";
import { renderMarkdown, renderMarkdownInline } from "../lib/markdown";
import { cls } from "../lib/format";
import { useThemeValue } from "../lib/theme";
import { useLightbox } from "./ui";
import { IconChevronRight, IconCode, IconDownload, IconFullscreen, IconMinimize } from "./icons";

const SD: any = (SmilesDrawerPkg as any).default || SmilesDrawerPkg;

// ---------------- Markdown HTML with delegated handlers ----------------

export function MarkdownHtml({
  text,
  inline,
  onAnchor,
  className,
}: {
  text: string;
  inline?: boolean;
  onAnchor?: (anchor: string, label: string) => void;
  className?: string;
}) {
  const html = useMemo(() => (inline ? renderMarkdownInline(text) : renderMarkdown(text)), [text, inline]);
  const onClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const copyBtn = target.closest("[data-copy]") as HTMLElement | null;
    if (copyBtn) {
      const codeEl = copyBtn.closest(".xz-code")?.querySelector("pre code");
      const code = codeEl ? codeEl.textContent || "" : "";
      navigator.clipboard?.writeText(code).catch(() => {});
      const old = copyBtn.textContent;
      copyBtn.textContent = "已复制";
      window.setTimeout(() => {
        copyBtn.textContent = old || "复制代码";
      }, 1500);
      return;
    }
    const img = target.closest("img") as HTMLImageElement | null;
    if (img && !inline) {
      useLightbox.getState().show(img.src, img.alt);
      return;
    }
    const a = target.closest("a") as HTMLAnchorElement | null;
    if (a) {
      const anchor = a.getAttribute("data-anchor");
      if (anchor) {
        e.preventDefault();
        if (onAnchor) onAnchor(anchor, (a.textContent || "").trim());
        return;
      }
    }
  };
  return (
    <div
      className={cls("md", className)}
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={onClick}
    />
  );
}

// ---------------- VizFrame ----------------

function buildVizSrcDoc(code: string, theme: string): string {
  const origin = window.location.origin;
  const cs = getComputedStyle(document.documentElement);
  const colorVars = [
    "--viz-1", "--viz-2", "--viz-3", "--viz-4", "--viz-5", "--viz-6",
    "--foreground", "--muted-foreground", "--destructive", "--canvas", "--ink", "--line", "--panel", "--background",
  ];
  const colors: Record<string, string> = {};
  for (const k of colorVars) colors[k] = cs.getPropertyValue(k).trim();
  const colorJson = JSON.stringify(colors);
  const canvas = colors["--canvas"] || (theme === "dark" ? "#161618" : "#ffffff");
  return `<!doctype html><html data-theme="${theme === "dark" ? "dark" : "light"}"><head><meta charset="utf-8">
<link rel="stylesheet" href="${origin}/vendor/katex/katex.min.css">
<style>
*{box-sizing:border-box}
html{color-scheme:${theme === "dark" ? "dark" : "light"}}
html,body{margin:0;padding:0;background:${canvas}}
body{padding:12px;font:14px/1.55 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",system-ui,sans-serif;color:${colors["--foreground"] || "#18181b"}}
button{cursor:pointer;font:inherit;padding:6px 12px;border-radius:8px;border:1px solid ${colors["--line"] || "#ddd"};background:${colors["--viz-1"] || "#2563eb"};color:#fff}
button.secondary{background:transparent;color:inherit}
input,select,textarea{font:inherit;color:inherit;background:transparent;border:1px solid ${colors["--line"] || "#ddd"};border-radius:6px;padding:3px 6px}
input[type=range]{accent-color:${colors["--viz-1"] || "#2563eb"};padding:0;border:0}
label{display:inline-flex;align-items:center;gap:4px}
.viz-controls{display:flex;flex-wrap:wrap;gap:10px 14px;align-items:center;margin-bottom:8px}
.viz-row{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center}
.form-label{display:inline-flex;flex-direction:column;align-items:flex-start;gap:4px;font-size:13px;color:${colors["--muted-foreground"] || "#71717a"}}
.card{border:1px solid ${colors["--line"] || "#ddd"};border-radius:12px;padding:10px 12px;background:${colors["--panel"] || "rgba(0,0,0,.03)"};display:flex;flex-direction:column;gap:4px}
.text-small{font-size:13px}
.text-muted{color:${colors["--muted-foreground"] || "#71717a"}}
.tabular-nums{font-variant-numeric:tabular-nums}
</style>
<script src="${origin}/vendor/katex/katex.min.js"></script>
<script src="${origin}/vendor/katex/contrib/mhchem.min.js"></script>
<script src="${origin}/vendor/katex/contrib/auto-render.min.js"></script>
<script src="${origin}/vendor/d3.min.js"></script>
<script src="${origin}/vendor/jsxgraphcore.js"></script>
<script src="${origin}/vendor/smiles-drawer.min.js"></script>
<script src="${origin}/vendor/3Dmol-min.js"></script>
<script type="importmap">{"imports":{"three":"${origin}/vendor/three.module.min.js","three/addons/":"${origin}/vendor/three-addons/"}}</script>
<script>
window.vizHost = {
  color: function(name) {
    var m = ${colorJson};
    if (m[name]) return m[name];
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#2563eb';
  },
  ask: function(q) { parent.postMessage({ type: 'xz-viz-ask', question: String(q == null ? '' : q) }, '*'); }
};
</script>
</head><body>
${code}
<script>
(function () {
  function renderTex() {
    if (!window.katex) return;
    document.querySelectorAll('[data-tex]').forEach(function (el) {
      try { katex.render(el.getAttribute('data-tex'), el, { throwOnError: false, displayMode: el.hasAttribute('data-display') }); } catch (e) {}
    });
    if (window.renderMathInElement) {
      try {
        renderMathInElement(document.body, { delimiters: [ { left: '$$', right: '$$', display: true }, { left: '$', right: '$', display: false } ], throwOnError: false });
      } catch (e) {}
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderTex); else renderTex();
  setTimeout(renderTex, 200);
  // tooltips
  document.querySelectorAll('[data-tooltip]').forEach(function (el) {
    el.title = el.getAttribute('data-tooltip') || '';
  });
  // report content height so the outer frame can grow/shrink to fit (no inner scrollbar)
  function __vizSyncHeight() {
    try {
      var b = document.body, d = document.documentElement;
      if (!b) return;
      var h = Math.ceil(Math.max(b.scrollHeight, b.offsetHeight, d.scrollHeight));
      parent.postMessage({ type: 'xz-viz-height', height: h }, '*');
    } catch (e) {}
  }
  window.addEventListener('load', __vizSyncHeight);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', __vizSyncHeight); else __vizSyncHeight();
  window.addEventListener('resize', __vizSyncHeight);
  if (window.ResizeObserver) {
    try {
      var __vizRo = new ResizeObserver(function () { __vizSyncHeight(); });
      __vizRo.observe(document.body);
      __vizRo.observe(document.documentElement);
    } catch (e) {}
  }
  [100, 300, 700, 1500].forEach(function (ms) { setTimeout(__vizSyncHeight, ms); });
})();
</script>
</body></html>`;
}

export function VizFrame({ title, code }: { title: string; code: string }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(430);
  const [maxed, setMaxed] = useState(false);
  const theme = useThemeValue();
  const srcDoc = useMemo(() => buildVizSrcDoc(code, theme), [code, theme]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (!frameRef.current || e.source !== frameRef.current.contentWindow) return;
      const data = e.data;
      if (data && data.type === "xz-viz-height") {
        const h = Number(data.height);
        if (isFinite(h) && h > 0) setHeight(Math.max(120, Math.min(4000, Math.round(h))));
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  useEffect(() => {
    const onFs = () => {
      setMaxed(document.fullscreenElement === wrapRef.current);
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const toggleFs = () => {
    if (document.fullscreenElement === wrapRef.current) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      wrapRef.current?.requestFullscreen?.({ navigationUI: "hide" } as any).catch(() => {});
    }
  };

  return (
    <div className="xz-viz" ref={wrapRef}>
      <div className="xz-viz-head">
        <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
          <IconCode size={14} /> {title || "交互演示"}
        </span>
        <span className="flex items-center gap-1">
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12.5px] text-ink-2 hover:bg-wash"
            title={maxed ? "退出全屏" : "全屏查看"}
            onClick={toggleFs}
          >
            {maxed ? <IconMinimize size={14} /> : <IconFullscreen size={14} />}
            {maxed ? "退出全屏" : "全屏查看"}
          </button>
        </span>
      </div>
      <iframe
        ref={frameRef}
        title={title || "交互演示"}
        sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads"
        srcDoc={srcDoc}
        style={{ height, background: "var(--canvas)" }}
      />
    </div>
  );
}

// ---------------- Smiles ----------------

function MoleculeSvg({ smiles, theme, height = 130 }: { smiles: string; theme: string; height?: number }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const svg = ref.current;
    if (!svg) return;
    svg.innerHTML = "";
    try {
      const parse = SD.parse || SD.SmilesDrawer?.parse;
      if (!parse) return;
      parse(
        smiles,
        (tree: any) => {
          try {
            const Drawer = SD.SvgDrawer || SD.SmilesDrawer?.SvgDrawer;
            const drawer = new Drawer({ width: 240, height, padding: 6, bondThickness: 1.5, fontSizeLarge: 11, fontSizeSmall: 8 });
            drawer.draw(tree, svg, theme === "dark" ? "dark" : "light", false);
          } catch {}
        },
        () => {}
      );
    } catch {}
  }, [smiles, theme, height]);
  return <svg ref={ref} viewBox="0 0 240 130" preserveAspectRatio="xMidYMid meet" style={{ width: "100%", maxWidth: 240, height }} />;
}

export function SmilesBlock({ title, code, route }: { title: string; code: string; route: boolean }) {
  const theme = useThemeValue();
  const parsed = useMemo(() => parseSmilesRoute(code), [code]);
  if (!route) {
    return (
      <div className="xz-smiles">
        {title && <div className="xz-smiles-title">{title}</div>}
        <div className="xz-smiles-row">
          {parsed.items.map((m, i) => (
            <div key={i} className="xz-smiles-mol">
              <MoleculeSvg smiles={m.smiles} theme={theme} />
              {m.name && <div className="xz-smiles-name">{m.name}</div>}
            </div>
          ))}
        </div>
      </div>
    );
  }
  const seq: React.ReactNode[] = [];
  parsed.items.forEach((m, i) => {
    seq.push(
      <div key={`m${i}`} className="xz-smiles-mol">
        <MoleculeSvg smiles={m.smiles} theme={theme} />
        {m.name && <div className="xz-smiles-name">{m.name}</div>}
      </div>
    );
    const arrow = parsed.arrows[i];
    if (arrow) {
      seq.push(
        <div key={`a${i}`} className="xz-smiles-arrow">
          <div className="cond-above">{arrow.above || ""}</div>
          <div className="arrow">{arrow.dir === "<=>" ? "⇌" : "→"}</div>
          <div className="cond-below">{arrow.below || ""}</div>
        </div>
      );
    }
  });
  return (
    <div className="xz-smiles">
      {title && <div className="xz-smiles-title">{title}</div>}
      <div className="xz-smiles-row">{seq}</div>
    </div>
  );
}

// ---------------- Block renderer ----------------

export function AssistantBlocks({
  nodes,
  onAnchor,
  onOpenPage,
  className,
}: {
  nodes: BlockNode[];
  onAnchor?: (anchor: string, label: string) => void;
  onOpenPage?: (node: Extract<BlockNode, { type: "page" }>) => void;
  className?: string;
}) {
  const renderNode = (node: BlockNode, key: React.Key): React.ReactNode => {
    switch (node.type) {
      case "md":
        return <MarkdownHtml key={key} text={node.text} onAnchor={onAnchor} className={className} />;
      case "details":
        return (
          <details key={key} data-layer="fold" className="xz-fold my-3 rounded-2xl border" style={{ borderColor: "var(--line)" }}>
            <summary className="flex min-h-11 cursor-pointer select-none items-center gap-2 rounded-2xl px-3.5 py-2 text-[15px] text-ink-2 hover:bg-wash">
              <IconChevronRight size={16} className="xz-chev shrink-0 transition-transform" />
              <span className="min-w-0 flex-1"><MarkdownHtml text={node.label} inline /></span>
            </summary>
            <div className="xz-fold-body px-4 pb-4 pt-1">
              <AssistantBlocks nodes={node.children} onAnchor={onAnchor} onOpenPage={onOpenPage} className={className} />
            </div>
          </details>
        );
      case "page":
        return (
          <button
            key={key}
            type="button"
            data-layer="page"
            onClick={() => onOpenPage && onOpenPage(node)}
            className="my-2 flex min-h-12 w-full items-center gap-2 rounded-2xl border px-4 py-2 text-left text-[15px] text-ink transition-colors hover:bg-wash"
            style={{ borderColor: "var(--line)" }}
          >
            <span className="min-w-0 flex-1 truncate">
              <MarkdownHtml text={node.label} inline />
            </span>
            <IconChevronRight size={16} className="shrink-0 text-ink-3" />
          </button>
        );
      case "viz":
        return <VizFrame key={key} title={node.title} code={node.code} />;
      case "smiles":
        return <SmilesBlock key={key} title={node.title} code={node.code} route={node.route} />;
      default:
        return null;
    }
  };
  return <>{nodes.map((n, i) => renderNode(n, i))}</>;
}

// ---------------- Deliverables ----------------

export interface Deliverable {
  kind: "PNG" | "PDF" | "SVG" | "ZIP";
  path: string;
  note?: string;
}

export function extractDeliverables(parts: any[]): Deliverable[] {
  const out: Deliverable[] = [];
  const seen = new Set<string>();
  const rx = /^(PNG|PDF|SVG|ZIP)\s*:\s*(\/[^\s（(]+?\.(?:png|pdf|svg|zip))(?:[（(]([^）)]*)[）)])?/gm;
  for (const p of parts || []) {
    if (!p || p.type !== "tool" || !p.output || typeof p.output !== "string") continue;
    let m: RegExpExecArray | null;
    rx.lastIndex = 0;
    while ((m = rx.exec(p.output))) {
      const kind = m[1] as Deliverable["kind"];
      const path = m[2];
      if (seen.has(path)) continue;
      seen.add(path);
      out.push({ kind, path, note: m[3] });
    }
  }
  return out;
}

export function DeliverableCard({ item }: { item: Deliverable }) {
  const url = fileUrl(item.path);
  const name = item.path.split("/").pop() || "文件";
  if (item.kind === "PNG" || item.kind === "SVG") {
    return (
      <div className="paper-row flex items-center gap-3 rounded-xl bg-panel px-3 py-2" style={{ border: "1px solid var(--line)" }}>
        <img src={url} alt={name} className="max-h-28 max-w-[10rem] cursor-zoom-in rounded-lg object-contain" onClick={() => useLightbox.getState().show(url, name)} />
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-[15px] font-medium text-ink">{name}</div>
          <div className="text-[13px] text-ink-3">{item.kind} · {item.note || "图片"}</div>
        </div>
        <a href={fileUrl(item.path, true)} download={name} className="flex size-10 shrink-0 items-center justify-center rounded-lg text-ink-2 hover:bg-wash" title={`下载 ${name}`} aria-label={`下载 ${name}`}>
          <IconDownload size={18} />
        </a>
      </div>
    );
  }
  return (
    <div className="paper-row flex items-center gap-3 rounded-xl bg-panel px-3 py-2" style={{ border: "1px solid var(--line)" }}>
      <div className="flex h-14 w-11 shrink-0 flex-col items-center justify-center rounded-md bg-canvas text-[10px] font-bold tracking-wide text-danger shadow-sm" style={{ border: "1px solid var(--line)" }}>
        {item.kind}
      </div>
      <div className="min-w-0 flex-1">
        <div className="line-clamp-2 text-[15px] font-medium text-ink">{name}</div>
        <div className="text-[13px] text-ink-3">{item.note ? `${item.kind} · ${item.note}` : item.kind}</div>
      </div>
      <a href={fileUrl(item.path, true)} download={name} className="flex size-10 shrink-0 items-center justify-center rounded-lg text-ink-2 hover:bg-wash" title={`下载 ${name}`} aria-label={`下载 ${name}`}>
        <IconDownload size={18} />
      </a>
    </div>
  );
}
