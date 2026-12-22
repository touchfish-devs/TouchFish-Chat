export function fmtMoney(micro: number): string {
  const n = Number(micro || 0) / 1_000_000;
  const abs = Math.abs(n);
  let s: string;
  // 大额也保留两位小数：之前 >=1000 时 toFixed(0) 四舍五入到整元，余额看起来「卡在」某个整数上
  if (abs >= 1000) s = abs.toFixed(2);
  else s = abs.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  const parts = s.split(".");
  if (!parts[1] || parts[1].length < 2) s = parts[0] + "." + ((parts[1] || "") + "00").slice(0, 2);
  return (n < 0 ? "-" : "") + "¥" + s;
}

export function fmtYuanSigned(micro: number): string {
  const v = fmtMoney(Math.abs(micro));
  return (micro > 0 ? "+" : micro < 0 ? "-" : "") + v;
}

export function parseYuanToMicro(text: string): number | null {
  const s = String(text || "").trim();
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  if (!isFinite(n)) return null;
  return Math.round(n * 1_000_000);
}

export function microToYuanStr(micro: number): string {
  const n = Number(micro || 0) / 1_000_000;
  return String(Number(n.toFixed(4)));
}

export function fmtTokens(n: number): string {
  const v = Number(n || 0);
  if (v >= 1e8) return (v / 1e8).toFixed(1) + " 亿";
  if (v >= 1e6) return (v / 1e4).toFixed(0) + " 万";
  if (v >= 1e4) return (v / 1e4).toFixed(1) + " 万";
  return v.toLocaleString("zh-CN");
}

function pad2(n: number): string {
  return n < 10 ? "0" + n : "" + n;
}

export function fmtTime(ms: number): string {
  const d = new Date(ms || 0);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function fmtDate(ms: number): string {
  const d = new Date(ms || 0);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function fmtDateFull(ms: number): string {
  const d = new Date(ms || 0);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

export function fmtDateTime(ms: number): string {
  const d = new Date(ms || 0);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function fmtRelative(ms: number): string {
  if (!ms) return "";
  const d = new Date(ms);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 86400000;
  if (ms >= startOfToday) return "今天";
  if (ms >= startOfToday - dayMs) return "昨天";
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

export function fmtDuration(ms: number): string {
  const t = Math.max(0, ms || 0);
  if (t < 1000) return "不到 1 秒";
  const s = Math.round(t / 1000);
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} 分 ${s % 60} 秒`;
  return `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
}

export function fmtSize(bytes: number): string {
  const b = Number(bytes || 0);
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function topPercent(hit: number, total: number): number {
  if (!total) return 0;
  return Math.round((hit / total) * 100);
}

export function cls(...xs: (string | false | null | undefined)[]): string {
  return xs.filter(Boolean).join(" ");
}
