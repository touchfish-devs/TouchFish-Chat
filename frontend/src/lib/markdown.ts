import MarkdownIt from "markdown-it";
import katex from "katex";
import "katex/contrib/mhchem";
import hljs from "highlight.js";
import { fileUrl } from "../api/client";

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const md: MarkdownIt = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: false,
  typographer: false,
});

md.use(function mathPlugin(md: any) {
  function mathInline(state: any, silent: boolean): boolean {
    const src: string = state.src;
    const pos = state.pos;
    const max = state.posMax;
    if (src.charCodeAt(pos) !== 0x24 /* $ */) return false;
    const display = src.charCodeAt(pos + 1) === 0x24;
    if (display) {
      // find closing $$ on the same paragraph (inline)
      let end = pos + 2;
      while (end < max - 1) {
        if (src[end] === "$" && src[end + 1] === "$" && src[end - 1] !== "\\") break;
        end++;
      }
      if (end >= max - 1) return false;
      const content = src.slice(pos + 2, end);
      if (!content.trim()) return false;
      if (!silent) {
        const token = state.push("math_block_inline", "math", 0);
        token.content = content;
        token.markup = "$$";
      }
      state.pos = end + 2;
      return true;
    }
    // single $: currency-safe rules (Pandoc style):
    // - opening $ must not be followed by whitespace
    // - closing $ must not be preceded by whitespace and must not be followed by a digit
    const next = src[pos + 1];
    if (next === undefined || next === " " || next === "\t" || next === "\n") return false;
    let end = pos + 1;
    let closePos = -1;
    while (end < max) {
      const ch = src[end];
      if (ch === "\\") {
        end += 2;
        continue;
      }
      if (ch === "$") {
        const prev = src[end - 1];
        const after = end + 1 < max ? src[end + 1] : "";
        const prevOk = prev !== " " && prev !== "\t" && prev !== "\n";
        const afterOk = !(after >= "0" && after <= "9");
        if (prevOk && afterOk) {
          closePos = end;
          break;
        }
        // a $ that cannot close this span (currency-like) aborts the opener so later $...$ still parse
        return false;
      }
      if (ch === "\n") break;
      end++;
    }
    if (closePos === -1) return false;
    const content = src.slice(pos + 1, closePos);
    if (!content.trim()) return false;
    if (!silent) {
      const token = state.push("math_inline", "math", 0);
      token.content = content;
      token.markup = "$";
    }
    state.pos = closePos + 1;
    return true;
  }

  function emitTrailingParagraph(state: any, trailing: string, lineNo: number): void {
    const t = (trailing || "").trim();
    if (!t) return;
    const open = state.push("paragraph_open", "p", 1);
    open.block = true;
    open.map = [lineNo, lineNo + 1];
    const inline = state.push("inline", "", 0);
    inline.content = t;
    inline.map = [lineNo, lineNo + 1];
    inline.children = [];
    const close = state.push("paragraph_close", "p", -1);
    close.block = true;
    close.map = [lineNo, lineNo + 1];
  }

  function mathBlock(state: any, startLine: number, endLine: number, silent: boolean): boolean {
    const src = state.src;
    const startPos = state.bMarks[startLine] + state.tShift[startLine];
    const endPos = state.eMarks[startLine];
    const firstLine = src.slice(startPos, endPos);
    if (!firstLine.startsWith("$$")) return false;
    const rest = firstLine.slice(2);
    const sameIdx = rest.indexOf("$$");
    if (sameIdx >= 0) {
      // single-line $$...$$ (keep whatever follows the closing $$ on the same line)
      const content = rest.slice(0, sameIdx);
      const trailing = rest.slice(sameIdx + 2);
      if (!content.trim()) return false;
      if (silent) return true;
      const token = state.push("math_block", "math", 0);
      token.content = content;
      token.block = true;
      token.map = [startLine, startLine + 1];
      emitTrailingParagraph(state, trailing, startLine);
      state.line = startLine + 1;
      return true;
    }
    let line = startLine + 1;
    let content = rest;
    let closed = false;
    let trailing = "";
    while (line < endLine) {
      const lineText = src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);
      if (!lineText.trim()) {
        // a blank line before any closing $$ means this $$ was never closed: leave it as plain text
        return false;
      }
      const closeIdx = lineText.indexOf("$$");
      if (closeIdx >= 0) {
        content += "\n" + lineText.slice(0, closeIdx);
        trailing = lineText.slice(closeIdx + 2);
        closed = true;
        break;
      }
      content += "\n" + lineText;
      line++;
    }
    if (!closed) return false;
    if (silent) return true;
    const token = state.push("math_block", "math", 0);
    token.content = content;
    token.block = true;
    token.map = [startLine, line + 1];
    emitTrailingParagraph(state, trailing, line);
    state.line = line + 1;
    return true;
  }

  md.inline.ruler.before("escape", "math_inline", mathInline);
  md.block.ruler.before("fence", "math_block", mathBlock, { alt: ["paragraph", "reference", "blockquote", "list"] });
});

function renderTex(tex: string, display: boolean): string {
  try {
    return katex.renderToString(tex, {
      displayMode: display,
      throwOnError: false,
      strict: "ignore",
      trust: false,
    });
  } catch {
    return `<code>${escapeHtml(tex)}</code>`;
  }
}

md.renderer.rules.math_inline = (tokens: any[], idx: number) => renderTex(tokens[idx].content, false);
md.renderer.rules.math_block_inline = (tokens: any[], idx: number) =>
  `<span class="xz-display-math">${renderTex(tokens[idx].content, true)}</span>`;
md.renderer.rules.math_block = (tokens: any[], idx: number) =>
  `<div class="xz-block-math">${renderTex(tokens[idx].content, true)}</div>`;

md.renderer.rules.fence = (tokens: any[], idx: number): string => {
  const token = tokens[idx];
  const info = (token.info || "").trim();
  const lang = (info.split(/\s+/)[0] || "").toLowerCase();
  const raw = token.content || "";
  let highlighted: string;
  let langLabel = lang || "text";
  try {
    if (lang && hljs.getLanguage(lang)) {
      highlighted = hljs.highlight(raw, { language: lang, ignoreIllegals: true }).value;
    } else {
      highlighted = escapeHtml(raw);
    }
  } catch {
    highlighted = escapeHtml(raw);
  }
  return (
    `<div class="xz-code" data-streamdown="code-block-body">` +
    `<div class="xz-code-head"><span>${escapeHtml(langLabel)}</span>` +
    `<button type="button" class="xz-code-copy" data-copy>复制代码</button></div>` +
    `<pre><code class="hljs">${highlighted}</code></pre></div>`
  );
};

const defaultImage = md.renderer.rules.image!;
md.renderer.rules.image = (tokens: any[], idx: number, options: any, env: any, self: any) => {
  const token = tokens[idx];
  const src = token.attrGet("src") || "";
  if (src && !/^(https?:)?\/\//.test(src) && !src.startsWith("data:")) {
    token.attrSet("src", fileUrl(src));
  }
  token.attrSet("loading", "lazy");
  return defaultImage(tokens, idx, options, env, self);
};

const defaultLinkOpen = md.renderer.rules.link_open ||
  function (tokens: any[], idx: number, options: any, env: any, self: any) {
    return self.renderToken(tokens, idx, options);
  };
md.renderer.rules.link_open = (tokens: any[], idx: number, options: any, env: any, self: any) => {
  const token = tokens[idx];
  const href = token.attrGet("href") || "";
  if (href.startsWith("#")) {
    token.attrSet("data-anchor", href.slice(1));
    token.attrSet("href", "javascript:void(0)");
  } else if (/^https?:/i.test(href)) {
    token.attrSet("target", "_blank");
    token.attrSet("rel", "noopener noreferrer");
  }
  return defaultLinkOpen(tokens, idx, options, env, self);
};

md.renderer.rules.table_open = () => '<div class="xz-md-table-wrap"><table>';
md.renderer.rules.table_close = () => "</table></div>";

function normalizeDelims(text: string): string {
  // convert \[...\] and \(...\) delimiters to $$...$$ / $...$, but never inside
  // fenced code blocks or inline backtick code spans, and never for escaped \\[
  let out = "";
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];

    // fenced code block starting at the beginning of a line
    if ((i === 0 || text[i - 1] === "\n") && (text.startsWith("```", i) || text.startsWith("~~~", i))) {
      const fenceChar = text[i];
      let j = text.indexOf("\n", i);
      if (j === -1) {
        out += text.slice(i);
        break;
      }
      out += text.slice(i, j + 1);
      i = j + 1;
      while (i < n) {
        const lineEnd = text.indexOf("\n", i);
        const line = lineEnd === -1 ? text.slice(i) : text.slice(i, lineEnd);
        const trimmed = line.trim();
        let isClose = trimmed.length >= 3;
        for (let k = 0; isClose && k < trimmed.length; k++) {
          if (trimmed[k] !== fenceChar) isClose = false;
        }
        if (lineEnd === -1) {
          out += text.slice(i);
          i = n;
          break;
        }
        out += text.slice(i, lineEnd + 1);
        i = lineEnd + 1;
        if (isClose) break;
      }
      continue;
    }

    // inline code span: copy verbatim until a matching run of backticks
    if (c === "`") {
      let run = 1;
      while (i + run < n && text[i + run] === "`") run++;
      let j = i + run;
      let found = -1;
      while (j < n) {
        if (text[j] === "`") {
          let r = 1;
          while (j + r < n && text[j + r] === "`") r++;
          if (r === run) {
            found = j;
            break;
          }
          j += r;
          continue;
        }
        j++;
      }
      if (found !== -1) {
        out += text.slice(i, found + run);
        i = found + run;
        continue;
      }
      out += text.slice(i, i + run);
      i += run;
      continue;
    }

    const escaped = i > 0 && text[i - 1] === "\\";
    if (!escaped && text.startsWith("\\[", i)) {
      const end = text.indexOf("\\]", i + 2);
      if (end >= 0) {
        out += "$$" + text.slice(i + 2, end) + "$$";
        i = end + 2;
        continue;
      }
    }
    if (!escaped && text.startsWith("\\(", i)) {
      const end = text.indexOf("\\)", i + 2);
      if (end >= 0) {
        out += "$" + text.slice(i + 2, end) + "$";
        i = end + 2;
        continue;
      }
    }
    out += c;
    i++;
  }
  return out;
}

export function renderMarkdown(text: string): string {
  try {
    return md.render(normalizeDelims(String(text || "")));
  } catch (e) {
    return `<p>${escapeHtml(String(text || ""))}</p>`;
  }
}

export function renderMarkdownInline(text: string): string {
  try {
    return md.renderInline(normalizeDelims(String(text || "")));
  } catch {
    return escapeHtml(String(text || ""));
  }
}

export { escapeHtml };
