export type BlockNode =
  | { type: "md"; text: string }
  | { type: "details"; label: string; children: BlockNode[] }
  | { type: "page"; label: string; anchor?: string; children: BlockNode[] }
  | { type: "viz"; title: string; code: string }
  | { type: "smiles"; title: string; code: string; route: boolean };

export interface ParsedContent {
  nodes: BlockNode[];
  pages: { node: Extract<BlockNode, { type: "page" }>; anchor?: string }[];
}

const OPEN_RE = /^(\+{3,})\s+(details|page)\s+(.+?)\s*$/;
const CLOSE_RE = /^(\+{3,})\s*$/;

export function parseBlocks(input: string): ParsedContent {
  const lines = String(input || "").replace(/\r\n/g, "\n").split("\n");
  const root: BlockNode[] = [];
  const stack: { plus: number; children: BlockNode[] }[] = [{ plus: 0, children: root }];
  let mdBuf: string[] = [];
  const pages: ParsedContent["pages"] = [];

  const flushMd = () => {
    if (!mdBuf.length) return;
    const text = mdBuf.join("\n");
    if (text.trim()) stack[stack.length - 1].children.push({ type: "md", text });
    mdBuf = [];
  };

  let i = 0;
  const n = lines.length;
  while (i < n) {
    const line = lines[i];

    // fenced code blocks (do not parse +++ inside)
    const fenceMatch = line.match(/^\s*(```+|~~~+)(.*)$/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const info = (fenceMatch[2] || "").trim();
      const lang = info.split(/\s+/)[0].toLowerCase();
      const title = info.slice(lang.length).trim();
      if (lang === "visualize" || lang === "smiles") {
        flushMd();
        const codeLines: string[] = [];
        i++;
        while (i < n && !lines[i].trim().startsWith(marker.slice(0, 3))) {
          codeLines.push(lines[i]);
          i++;
        }
        i++; // skip closing fence
        const code = codeLines.join("\n");
        if (lang === "visualize") {
          stack[stack.length - 1].children.push({ type: "viz", title: title || "交互演示", code });
        } else {
          const route = />>|<=>/.test(code);
          stack[stack.length - 1].children.push({ type: "smiles", title: title || "结构式", code, route });
        }
        continue;
      }
      // normal fence: keep inside md buffer until closing fence
      mdBuf.push(line);
      i++;
      while (i < n) {
        mdBuf.push(lines[i]);
        const closeHit = lines[i].trim().startsWith(marker.slice(0, 3));
        i++;
        if (closeHit) break;
      }
      continue;
    }

    const open = line.match(OPEN_RE);
    if (open) {
      flushMd();
      let label = open[3].trim();
      let anchor: string | undefined;
      const am = label.match(/\s*\{#([\w-]+)\}\s*$/);
      if (am) {
        anchor = am[1];
        label = label.slice(0, am.index).trim();
      }
      const node: BlockNode =
        open[2] === "page"
          ? { type: "page", label, anchor, children: [] }
          : { type: "details", label, children: [] };
      stack[stack.length - 1].children.push(node);
      if (node.type === "page") pages.push({ node, anchor });
      stack.push({ plus: open[1].length, children: node.children });
      i++;
      continue;
    }

    const close = line.match(CLOSE_RE);
    if (close && close[1].length === stack[stack.length - 1].plus) {
      flushMd();
      stack.pop();
      i++;
      continue;
    }

    mdBuf.push(line);
    i++;
  }
  flushMd();
  return { nodes: root, pages };
}

export function nodesToText(nodes: BlockNode[]): string {
  const parts: string[] = [];
  for (const n of nodes) {
    if (n.type === "md") parts.push(n.text);
    else if (n.type === "viz") parts.push(n.title);
    else if (n.type === "smiles") parts.push(n.title);
    else parts.push(n.label, ...nodesToText(n.children));
  }
  return parts.join("\n");
}

export interface SmilesRow {
  items: { type: "mol"; smiles: string; name: string }[];
  arrows: { dir: "->" | "<=>"; above?: string; below?: string }[];
}

export function parseSmilesRoute(code: string): SmilesRow {
  let items: SmilesRow["items"] = [];
  const arrows: SmilesRow["arrows"] = [];
  for (const raw of code.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith(">>") || line.startsWith("<=>") || line.startsWith(">")) {
      const reversible = line.startsWith("<=>");
      const rest = line.replace(/^(<=>|>>|>)/, "");
      const clean = rest.split("__")[0].trim();
      const [above, below] = clean.split("|").map((s) => (s || "").trim());
      arrows.push({ dir: reversible ? "<=>" : "->", above: above || undefined, below: below || undefined });
    } else if (line.startsWith("__") && arrows.length) {
      // condition JSON extension: parsed loosely
      continue;
    } else {
      const sp = line.match(/^(\S+)(?:\s+(.*))?$/);
      if (sp) items.push({ type: "mol", smiles: sp[1], name: (sp[2] || "").trim() });
    }
  }
  return { items, arrows };
}
