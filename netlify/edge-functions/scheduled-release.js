// Scheduled release for VelaOra articles (Netlify Edge Function).
//
// An article whose <meta property="article:published_time"> date is later
// than today's date in New Zealand returns "404 Not Found" (with noindex),
// so it can't be read or indexed before its release date. On the release
// date it appears automatically — no redeploy needed.
//
// It also removes not-yet-released articles from:
//   /search-index.json  (site search)
//   /sitemap.xml        (search engines)
//   /llms.txt           (AI search)
// using the release dates ("r") that tools/build.py writes into search-index.json.
//
// If anything goes wrong, the page is served unchanged (fail-open), so this
// can never take the site down.

const BYPASS_HEADER = "x-vo-schedule-internal";

export function todayNZ(now = new Date()) {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Pacific/Auckland", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

function notFound() {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Page not found | VelaOra</title><link rel="stylesheet" href="/assets/vo.css"></head><body style="font-family:Nunito,system-ui,sans-serif;text-align:center;padding:80px 20px"><h1 style="font-family:'Cormorant Garamond',serif;font-weight:500">This page isn't available yet</h1><p><a href="/articles">Browse all articles</a> · <a href="/">VelaOra home</a></p></body></html>`;
  return new Response(html, {
    status: 404,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "x-robots-tag": "noindex",
      "cache-control": "no-store",
    },
  });
}

// slug -> release date, from the unfiltered search index
async function releaseMap(request) {
  const res = await fetch(new URL("/search-index.json", request.url), {
    headers: { [BYPASS_HEADER]: "1" },
  });
  if (!res.ok) throw new Error("search-index " + res.status);
  const items = await res.json();
  const map = {};
  for (const it of items) if (it && it.r && it.u) map[it.u.replace(/^\//, "")] = it.r;
  return map;
}

function futureSlugs(map, today) {
  return Object.keys(map).filter((slug) => map[slug] > today);
}

export function filterSitemap(xml, future) {
  if (!future.length) return xml;
  return xml.replace(/[ \t]*<url>\s*<loc>https?:\/\/[^<]+\/([^<\/]+)<\/loc>[\s\S]*?<\/url>\r?\n?/g,
    (block, slug) => (future.includes(slug) ? "" : block));
}

export function filterLlms(txt, future) {
  if (!future.length) return txt;
  return txt.split("\n").filter((line) =>
    !future.some((slug) => line.includes("velaora.co.nz/" + slug + ")"))).join("\n");
}

export default async function handler(request, context) {
  if (request.headers.get(BYPASS_HEADER)) return context.next();

  const url = new URL(request.url);
  const path = url.pathname;
  const today = todayNZ();

  const res = await context.next();
  if (!res.ok) return res;

  try {
    if (path === "/search-index.json") {
      const items = await res.json();
      const kept = items.filter((it) => !(it && it.r && it.r > today));
      return new Response(JSON.stringify(kept), { status: 200, headers: res.headers });
    }

    if (path === "/sitemap.xml" || path === "/llms.txt") {
      const body = await res.text();
      const future = futureSlugs(await releaseMap(request), today);
      const out = path === "/sitemap.xml" ? filterSitemap(body, future) : filterLlms(body, future);
      return new Response(out, { status: 200, headers: res.headers });
    }

    const type = res.headers.get("content-type") || "";
    if (!type.includes("text/html")) return res;

    const html = await res.text();
    const m = html.match(/<meta\s+property="article:published_time"\s+content="(\d{4}-\d{2}-\d{2})"/);
    if (m && m[1] > today) return notFound();
    return new Response(html, { status: res.status, headers: res.headers });
  } catch (_err) {
    // Fail open: never break the site because of this function.
    return fetch(request.url, { headers: { [BYPASS_HEADER]: "1" } });
  }
}

export const config = {
  path: "/*",
  excludedPath: [
    "/assets/*", "/images/*",
    "/*.css", "/*.js", "/*.jpg", "/*.jpeg", "/*.png", "/*.webp", "/*.gif",
    "/*.svg", "/*.ico", "/*.mp3", "/*.pdf", "/robots.txt", "/favicon.svg",
  ],
  onError: "bypass",
};
