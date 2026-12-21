"""web_search & open_url (best-effort online access)."""
import html as html_lib
import re
from html.parser import HTMLParser
from urllib.parse import parse_qs, unquote, urlparse

import httpx

from .. import workspace as ws
from ..db import get_db, get_setting
from .context import ToolContext, ToolError, register

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"


class _DDGParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.results: list[dict] = []
        self._cur: dict | None = None
        self._in_title = False
        self._in_snippet = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        cls = a.get("class") or ""
        if tag == "a" and "result__a" in cls:
            self._cur = {"title": "", "url": a.get("href") or "", "snippet": ""}
            self._in_title = True
        elif tag == "a" and "result__snippet" in cls and self._cur is not None:
            self._in_snippet = True
        elif tag == "td" and "result-snippet" in cls and self._cur is not None:
            self._in_snippet = True

    def handle_endtag(self, tag):
        if tag == "a":
            if self._in_title:
                self._in_title = False
            if self._in_snippet:
                self._in_snippet = False
        if tag == "td" and self._in_snippet:
            self._in_snippet = False
        if tag == "a" and self._cur is not None and not self._in_snippet and self._cur["title"] and not self.results_has(self._cur):
            self.results.append(self._cur)
            self._cur = None

    def results_has(self, cur):
        return any(r is cur for r in self.results)

    def handle_data(self, data):
        if self._cur is None:
            return
        if self._in_title:
            self._cur["title"] += data
        elif self._in_snippet:
            self._cur["snippet"] += data


def _ddg_decode(url: str) -> str:
    if url.startswith("//"):
        url = "https:" + url
    if "duckduckgo.com/l/" in url:
        q = parse_qs(urlparse(url).query)
        if "uddg" in q:
            return unquote(q["uddg"][0])
    return url


def _deepseek_creds(ctx: ToolContext) -> tuple[str, str] | None:
    """DeepSeek Search/Fetch API 凭据：优先用管理员配置，否则复用当前 DeepSeek 模型接口的 Key。"""
    with get_db() as conn:
        key = (get_setting(conn, "deepseek_search_api_key", "") or "").strip()
        base = (get_setting(conn, "deepseek_search_base_url", "") or "").strip() or "https://api.deepseek.com"
    if not key:
        prov = (ctx.extra or {}).get("provider") or {}
        pb = str(prov.get("base_url") or "")
        if "deepseek.com" in pb.lower() and prov.get("api_key"):
            key = str(prov["api_key"])
            base = pb
    if not key:
        return None
    base = base.rstrip("/")
    if base.endswith("/chat/completions"):
        base = base[: -len("/chat/completions")]
    base = re.sub(r"/anthropic$", "", base)
    base = re.sub(r"/v\d+$", "", base)
    return base, key


def _ds_search(ctx: ToolContext, query: str, count: int = 8) -> list[dict] | None:
    creds = _deepseek_creds(ctx)
    if not creds:
        return None
    base, key = creds
    resp = httpx.post(
        f"{base}/v1/tools/search",
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
        json={"query": query[:1000], "count": max(1, min(int(count), 50))},
        timeout=25.0,
    )
    if resp.status_code >= 400:
        raise RuntimeError(f"DeepSeek 搜索接口返回 {resp.status_code}：{resp.text[:200]}")
    data = resp.json() or {}
    results = data.get("results")
    return results if isinstance(results, list) else []


def _format_ds_results(query: str, results: list[dict]) -> str:
    lines = [f"关于「{query}」的搜索结果："]
    shown = 0
    for r in results[:8]:
        if not isinstance(r, dict):
            continue
        shown += 1
        title = str(r.get("title") or "").strip()
        url = str(r.get("url") or "").strip()
        body = str(r.get("summary") or r.get("snippet") or "").strip()
        meta = []
        if r.get("site_name"):
            meta.append(str(r.get("site_name")))
        if r.get("date"):
            meta.append(str(r.get("date"))[:10])
        line = f"{shown}. {title}\n   {url}\n   {body[:500]}"
        if meta:
            line += f"\n   来源：{' · '.join(meta)}"
        lines.append(line)
    lines.append("以上为搜索结果（含长摘要），请引用来源并在必要时用 open_url 打开原文核对。")
    return "\n".join(lines)


@register(
    "web_search",
    "联网搜索网页，返回若干条结果（标题、网址、摘要）。用于查询实时信息、资料核实。若结果为空不代表内容不存在，可换关键词再试。",
    {
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "搜索关键词"},
            "domains": {"type": "array", "items": {"type": "string"}, "description": "可选：限定域名"},
        },
        "required": ["query"],
    },
    label=lambda a: f"搜索：{str(a.get('query') or '')[:24]}",
)
def tool_web_search(ctx: ToolContext, args: dict) -> str:
    query = str(args.get("query") or "").strip()
    if not query:
        raise ToolError("缺少 query")
    if len(query) > 400:
        query = query[:400]
    domains = args.get("domains") or []
    ds_err = None
    try:
        ds_query = query + (" " + " OR ".join(f"site:{d}" for d in domains[:3]) if domains else "")
        ds_res = _ds_search(ctx, ds_query, 8)
    except Exception as e:  # noqa: BLE001
        ds_res = None
        ds_err = f"{type(e).__name__}: {e}"
    if ds_res is not None:
        cleaned = [r for r in ds_res if isinstance(r, dict) and str(r.get("url") or "").startswith("http")]
        if cleaned:
            return _format_ds_results(query, cleaned)
        return f"没有找到关于「{query}」的搜索结果（可换关键词重试）。"
    # built-in DuckDuckGo fallback
    if domains:
        query = query + " (" + " OR ".join(f"site:{d}" for d in domains[:3]) + ")"
    headers = {"User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8"}
    results: list[dict] = []
    ddg_err = None
    try:
        with httpx.Client(timeout=15.0, follow_redirects=True, headers=headers) as client:
            resp = client.post("https://html.duckduckgo.com/html/", data={"q": query, "kl": "cn-zh"})
            if resp.status_code == 200:
                parser = _DDGParser()
                parser.feed(resp.text)
                results = parser.results
            if not results:
                resp2 = client.get("https://lite.duckduckgo.com/lite/", params={"q": query})
                if resp2.status_code == 200:
                    parser = _DDGParser()
                    parser.feed(resp2.text)
                    results = parser.results
    except Exception as e:  # noqa: BLE001
        ddg_err = f"{type(e).__name__}: {e}"
    # dedupe
    seen = set()
    cleaned = []
    for r in results:
        url = _ddg_decode(r["url"])
        if not url.startswith("http") or url in seen:
            continue
        seen.add(url)
        cleaned.append({"title": html_lib.unescape(r["title"]).strip(), "url": url, "snippet": re.sub(r"\s+", " ", html_lib.unescape(r["snippet"])).strip()})
        if len(cleaned) >= 8:
            break
    if not cleaned:
        err = ddg_err or ds_err
        if err:
            return f"搜索失败（网络不可用或被拦截）：{err}。可以稍后重试或改用 open_url 直接打开已知网址。"
        return f"没有找到关于「{query}」的搜索结果（可能是网络受限或关键词过窄，可换关键词重试）。"
    lines = [f"关于「{query}」的搜索结果："]
    for i, r in enumerate(cleaned, 1):
        lines.append(f"{i}. {r['title']}\n   {r['url']}\n   {r['snippet'][:220]}")
    lines.append("以上为搜索结果摘要，请引用来源并在必要时用 open_url 打开原文核对。")
    return "\n".join(lines)


class _TextExtractor(HTMLParser):
    def __init__(self):
        super().__init__()
        self.skip = 0
        self.parts: list[str] = []
        self.title = ""
        self._in_title = False

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "noscript", "svg", "head"):
            self.skip += 1
        if tag == "title":
            self._in_title = True
        if tag in ("p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "section", "article"):
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style", "noscript", "svg", "head") and self.skip > 0:
            self.skip -= 1
        if tag == "title":
            self._in_title = False

    def handle_data(self, data):
        if self.skip > 0:
            return
        if self._in_title:
            self.title += data
            return
        self.parts.append(data)


@register(
    "open_url",
    "打开指定网址：网页会提取正文文本返回（每次最多约 60000 字符，可用 from 继续读）；PDF/图片/Office 文件会下载到工作区 /uploads/。需要登录的页面无法访问。",
    {
        "type": "object",
        "properties": {
            "url": {"type": "string", "description": "要打开的网址"},
            "from": {"type": "integer", "description": "继续阅读的字符位置"},
        },
        "required": ["url"],
    },
    label=lambda a: f"打开网页：{urlparse(str(a.get('url') or '')).hostname or str(a.get('url') or '')[:24]}",
)
def tool_open_url(ctx: ToolContext, args: dict) -> str:
    url = str(args.get("url") or "").strip()
    if not re.match(r"^https?://", url):
        raise ToolError("url 需要以 http:// 或 https:// 开头")
    start = max(0, int(args.get("from") or 0))
    creds = _deepseek_creds(ctx)
    if creds:
        try:
            base, key = creds
            r = httpx.post(
                f"{base}/v1/tools/fetch",
                headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                json={"url": url[:8192]},
                timeout=35.0,
            )
            if r.status_code == 200:
                j = r.json() or {}
                content = str(j.get("content") or "")
                title = str(j.get("title") or "")
                if content.strip():
                    piece = content[start:start + 60000]
                    head = f"《{title or url}》\n{url}\n\n"
                    tail = f"\n\n（已读至 {start + len(piece)} / 共 {len(content)} 字符；用 from={start + len(piece)} 继续）" if start + len(piece) < len(content) else ""
                    return head + piece + tail
        except Exception:
            pass
    headers = {"User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8"}
    try:
        with httpx.Client(timeout=25.0, follow_redirects=True, headers=headers) as client:
            with client.stream("GET", url) as resp:
                if resp.status_code >= 400:
                    return f"打开失败：HTTP {resp.status_code}"
                ctype = (resp.headers.get("content-type") or "").lower()
                is_binary = any(k in ctype for k in ("pdf", "image/", "msword", "officedocument", "presentation", "excel", "zip", "octet-stream"))
                if is_binary:
                    data = resp.read()
                    if len(data) > 25 * 1024 * 1024:
                        return "文件超过 25 MB，未下载。"
                    name = unquote(urlparse(url).path.rsplit("/", 1)[-1]) or "downloaded"
                    rel = ws.unique_upload_rel(name)
                    p = ws.abs_path(ctx.username, rel)
                    p.parent.mkdir(parents=True, exist_ok=True)
                    p.write_bytes(data)
                    return f"已下载到 /{rel}（{len(data)} 字节，{ctype}）。可用 read 读取 PDF 内容或直接引用路径。"
                raw = bytearray()
                for chunk in resp.iter_bytes():
                    raw.extend(chunk)
                    if len(raw) > 3_000_000:
                        break
                html_text = raw.decode("utf-8", "replace")
    except Exception as e:  # noqa: BLE001
        return f"打开失败：{type(e).__name__}: {e}"
    ex = _TextExtractor()
    try:
        ex.feed(html_text)
    except Exception:
        pass
    text = "".join(ex.parts)
    text = re.sub(r"[ \t\r\f\v]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n\n", text).strip()
    piece = text[start:start + 60000]
    head = f"《{ex.title.strip() or url}》\n{url}\n\n"
    if not piece:
        return head + "（页面没有可提取的正文，可能需要登录或由脚本渲染）"
    tail = f"\n\n（已读至 {start + len(piece)} / 共 {len(text)} 字符；用 from={start + len(piece)} 继续）" if start + len(piece) < len(text) else ""
    return head + piece + tail
