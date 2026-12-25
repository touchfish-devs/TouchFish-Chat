const ASSET_RE = /\/assets\/[^"'\s>]+\.(?:js|css)/g;

function extractAssets(html: string): string[] {
  return [...new Set(html.match(ASSET_RE) ?? [])];
}

function loadedAssets(): string[] {
  return Array.from(document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>("script[src], link[href]")).map(
    (el) => new URL(el instanceof HTMLScriptElement ? el.src : el.href, location.href).pathname
  );
}

// Returns a token identifying the newer build when the deployed index.html
// references assets this page hasn't loaded, otherwise null.
export async function checkForNewVersion(): Promise<string | null> {
  try {
    const res = await fetch("/", { cache: "no-store" });
    if (!res.ok) return null;
    const remote = extractAssets(await res.text());
    if (!remote.length) return null;
    const current = new Set(loadedAssets());
    return remote.some((a) => !current.has(a)) ? remote.join(" ") : null;
  } catch {
    return null;
  }
}
