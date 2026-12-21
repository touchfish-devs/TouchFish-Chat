export class ApiError extends Error {
  status: number;
  code?: string;
  body: any;
  constructor(status: number, message: string, body?: any) {
    super(message);
    this.status = status;
    this.code = body && typeof body === "object" ? body.code : undefined;
    this.body = body;
  }
}

function defaultMessage(status: number): string {
  const map: Record<number, string> = {
    400: "请求有误",
    401: "登录已过期，请重新登录",
    403: "没有权限执行此操作",
    404: "找不到该内容",
    409: "内容冲突，请刷新后重试",
    413: "文件太大",
    415: "不支持的文件类型",
    429: "操作太频繁",
    500: "服务器出错，请稍后再试",
    502: "服务暂时不可用，请稍后再试",
    503: "服务暂时不可用，请稍后再试",
  };
  return map[status] || `请求失败（${status}）`;
}

interface ApiOpts {
  method?: string;
  body?: any;
  headers?: Record<string, string>;
}

export async function api<T = any>(path: string, opts: ApiOpts = {}): Promise<T> {
  const init: RequestInit = {
    method: opts.method || (opts.body !== undefined ? "POST" : "GET"),
    credentials: "same-origin",
    headers: { ...(opts.headers || {}) },
  };
  if (opts.body !== undefined) {
    if (typeof FormData !== "undefined" && opts.body instanceof FormData) {
      init.body = opts.body;
    } else {
      (init.headers as Record<string, string>)["content-type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
  }
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch (e: any) {
    if (e && e.name === "AbortError") throw e;
    throw new ApiError(0, "网络连接失败，请检查网络后重试");
  }
  if (!res.ok) {
    let body: any = null;
    const text = await res.text().catch(() => "");
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    const msg =
      (body && typeof body === "object" && (body.error || body.message)) ||
      (typeof body === "string" && body.length < 200 && !body.startsWith("<") && body) ||
      defaultMessage(res.status);
    throw new ApiError(res.status, String(msg), body);
  }
  if (res.status === 204) return undefined as any;
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("application/json")) return (await res.json()) as T;
  return (await res.text()) as any;
}

export function normalizePath(p: string): string {
  return String(p || "")
    .replace(/^workspace:\//, "")
    .replace(/^\/+/, "");
}

export function fileUrl(path: string, download = false): string {
  const rel = normalizePath(path);
  return `/api/files/raw?path=${encodeURIComponent(rel)}${download ? "&download=1" : ""}`;
}

export function downloadFile(path: string, name?: string): void {
  const a = document.createElement("a");
  a.href = fileUrl(path, true);
  a.download = name || normalizePath(path).split("/").pop() || "file";
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function uploadFile(
  file: File,
  fields: Record<string, string> = {},
  onProgress?: (percent: number) => void
): Promise<{ url: string; path: string; filename: string; mediaType: string; size: number }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/upload");
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let body: any = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && body) {
        resolve(body);
      } else {
        reject(new ApiError(xhr.status, (body && body.error) || defaultMessage(xhr.status), body));
      }
    };
    xhr.onerror = () => reject(new ApiError(0, "上传失败，请检查网络"));
    xhr.onabort = () => reject(new ApiError(0, "已取消上传"));
    const fd = new FormData();
    fd.append("file", file, file.name);
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    xhr.send(fd);
  });
}

export async function streamChat(
  chatId: string,
  body: any,
  onEvent: (ev: any) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/messages`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    let b: any = null;
    const text = await res.text().catch(() => "");
    try {
      b = JSON.parse(text);
    } catch {
      b = text;
    }
    const msg = (b && typeof b === "object" && (b.error || b.message)) || defaultMessage(res.status);
    throw new ApiError(res.status, String(msg), b);
  }
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        let data = "";
        for (const line of chunk.split("\n")) {
          if (line.startsWith("data:")) data += line.slice(5).trim();
        }
        if (!data) continue;
        try {
          onEvent(JSON.parse(data));
        } catch {
          /* ignore malformed chunk */
        }
      }
    }
  } catch (e: any) {
    if (e && e.name === "AbortError") return;
    throw e;
  }
}
