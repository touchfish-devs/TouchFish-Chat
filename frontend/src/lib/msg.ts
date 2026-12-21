export interface QuoteItem {
  messageId: string;
  text: string;
  before: string;
  after: string;
  comment?: string;
  shown?: string;
  card?: { front: string; answer: string; line?: string };
}

export interface ParsedUserParts {
  text: string;
  intent: string | null;
  quotes: QuoteItem[];
  mentions: { id: string; title: string; at: number; start: number; end: number }[];
  files: { path: string; url: string; filename: string; mediaType: string }[];
  steer: boolean;
  layer: any | null;
}

const INTENT_RE = /^\[\[intent:([a-z]+)\]\]$/;
const QUOTE_RE = /^\[\[quote:(\{[\s\S]*\})\]\]$/;
const LAYER_RE = /^\[\[layer:(\{[\s\S]*\})\]\]$/;
const CHAT_RE = /^\[\[chat:(\{[\s\S]*\})\]\]$/;

export function parseUserParts(parts: any[]): ParsedUserParts {
  const out: ParsedUserParts = { text: "", intent: null, quotes: [], mentions: [], files: [], steer: false, layer: null };
  const texts: string[] = [];
  for (const p of parts || []) {
    if (!p || typeof p !== "object") continue;
    if (p.type === "file") {
      out.files.push({ path: p.path || "", url: p.url || "", filename: p.filename || "文件", mediaType: p.mediaType || "" });
      continue;
    }
    if (p.type !== "text") continue;
    const t = String(p.text || "");
    const trimmed = t.trim();
    if (trimmed === "[[steer]]") {
      out.steer = true;
      continue;
    }
    let m = trimmed.match(INTENT_RE);
    if (m) {
      out.intent = m[1];
      continue;
    }
    m = trimmed.match(QUOTE_RE);
    if (m) {
      try {
        const q = JSON.parse(m[1]);
        if (q && typeof q === "object") {
          out.quotes.push({
            messageId: String(q.messageId || ""),
            text: String(q.text || ""),
            before: String(q.before || ""),
            after: String(q.after || ""),
            comment: q.comment ? String(q.comment) : undefined,
            shown: q.shown ? String(q.shown) : undefined,
            card: q.card && q.card.front ? { front: String(q.card.front), answer: String(q.card.answer || ""), line: q.card.line } : undefined,
          });
        }
      } catch {}
      continue;
    }
    m = trimmed.match(LAYER_RE);
    if (m) {
      try {
        out.layer = JSON.parse(m[1]);
      } catch {}
      continue;
    }
    m = trimmed.match(CHAT_RE);
    if (m) {
      try {
        const c = JSON.parse(m[1]);
        if (c && c.id) out.mentions.push({ id: String(c.id), title: String(c.title || ""), at: Number(c.at || 0), start: Number(c.start || 0), end: Number(c.end || 0) });
      } catch {}
      continue;
    }
    texts.push(t);
  }
  out.text = texts.join("\n");
  return out;
}

export function isMarkerText(t: string): boolean {
  const s = (t || "").trim();
  return s === "[[steer]]" || INTENT_RE.test(s) || QUOTE_RE.test(s) || LAYER_RE.test(s) || CHAT_RE.test(s);
}

export function extractMainText(parts: any[]): string {
  return parseUserParts(parts).text;
}

export function buildUserParts(opts: {
  text: string;
  intent?: string | null;
  quotes?: QuoteItem[];
  files?: { path: string; url: string; filename: string; mediaType: string }[];
  mentions?: { id: string; title: string; at: number; start: number; end: number }[];
  layer?: any | null;
  steer?: boolean;
}): any[] {
  const parts: any[] = [];
  if (opts.steer) parts.push({ type: "text", text: "[[steer]]" });
  if (opts.layer) parts.push({ type: "text", text: `[[layer:${JSON.stringify(opts.layer)}]]` });
  if (opts.intent) parts.push({ type: "text", text: `[[intent:${opts.intent}]]` });
  for (const q of opts.quotes || []) {
    const payload: any = { messageId: q.messageId || "", text: q.text, before: q.before || "", after: q.after || "" };
    if (q.comment && q.comment.trim()) payload.comment = q.comment.trim();
    if (q.shown) payload.shown = q.shown.slice(0, 3000);
    if (q.card) payload.card = q.card;
    parts.push({ type: "text", text: `[[quote:${JSON.stringify(payload)}]]` });
  }
  for (const f of opts.files || []) {
    parts.push({ type: "file", path: f.path, url: f.url || "", filename: f.filename, mediaType: f.mediaType });
  }
  if (opts.text) parts.push({ type: "text", text: opts.text });
  for (const m of opts.mentions || []) {
    parts.push({ type: "text", text: `[[chat:${JSON.stringify(m)}]]` });
  }
  return parts;
}

export function messagePreviewText(message: any): string {
  if (!message) return "";
  if (message.role === "user") {
    return parseUserParts(message.parts).text.replace(/\s+/g, " ").slice(0, 80);
  }
  const texts = (message.parts || []).filter((p: any) => p.type === "text").map((p: any) => p.text).join(" ");
  return texts.replace(/\s+/g, " ").slice(0, 80);
}

export function fileKind(mediaType: string, filename: string): "image" | "pdf" | "markdown" | "text" | "other" {
  const ext = (filename.split(".").pop() || "").toLowerCase();
  if (mediaType.startsWith("image/") || ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"].includes(ext)) return "image";
  if (mediaType === "application/pdf" || ext === "pdf") return "pdf";
  if (ext === "md" || ext === "markdown" || mediaType === "text/markdown") return "markdown";
  if (mediaType.startsWith("text/") || ["txt", "json", "csv", "tex", "html"].includes(ext)) return "text";
  return "other";
}

export const INTENT_LABELS: Record<string, string> = {
  pigai: "提交续写批改",
  luru: "录入新题",
  explain: "讲一道题",
  distill: "整理课堂笔记",
  check: "核对作业",
  exam: "整卷精讲",
};

export const INTENT_PLACEHOLDERS: Record<string, string> = {
  pigai: "粘贴写好的两段续写，或拍照上传手写稿",
  luru: "拍照上传新题，可同时提交续写稿",
  explain: "拍照上传或输入题目",
  distill: "上传讲义或笔记照片，支持多张",
  check: "上传作业照片（可多张），可注明重点讲解的题号",
  exam: "上传整张试卷的照片或 PDF，可附答案和订正",
};
