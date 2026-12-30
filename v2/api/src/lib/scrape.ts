// Reads a product page (name + photo) and an Instagram post (cover + title from the caption). No AI, no keys.
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

const decode = (s: string) => String(s || "")
  .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/\\u0026/g, "&").replace(/\\\//g, "/");

function meta(html: string, ...names: string[]) {
  const end = html.indexOf("</head>"); html = html.slice(0, end > 0 ? end : 300_000);
  for (const n of names) {
    const a = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${n}["'][^>]*content=["']([^"']+)["']`, "i"))
      || html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${n}["']`, "i"));
    if (a) return decode(a[1]).trim();
  }
  return "";
}

async function readPage(url: string, maxBytes = 900_000) {
  const r = await fetch(url, { redirect: "follow", headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-IN,en;q=0.9" } });
  let html = "";
  if (r.body) { const rd = r.body.getReader(), dec = new TextDecoder(); let got = 0;
    while (got < maxBytes) { const { done, value } = await rd.read(); if (done) break; got += value.length; html += dec.decode(value, { stream: true }); }
    try { await rd.cancel(); } catch {} }
  return { finalUrl: r.url || url, html };
}

export function storeOf(link: string) {
  try {
    const h = new URL(link).hostname.replace(/^www\./, "").toLowerCase();
    if (/amazon|amzn/.test(h)) return "Amazon";
    const known: Record<string, string> = { "myntra.com": "Myntra", "flipkart.com": "Flipkart", "ajio.com": "Ajio", "meesho.com": "Meesho", "nykaa.com": "Nykaa", "nykaafashion.com": "Nykaa", "hamleys.in": "Hamleys", "thesouledstore.com": "The Souled Store" };
    for (const k in known) if (h.endsWith(k)) return known[k];
    const base = h.split(".").slice(-2, -1)[0] || h; return base.charAt(0).toUpperCase() + base.slice(1);
  } catch { return ""; }
}
/** a brand's own shop (blix.in → Blix); marketplaces sell many brands, so none */
export const guessBrand = (link: string) => (/amazon|amzn|flipkart|myntra|ajio|meesho|nykaa|hamleys/i.test(link || "") ? "" : storeOf(link));
export const asinOf = (url: string) => (String(url).match(/\/(?:dp|gp\/product|gp\/aw\/d|d)\/([A-Z0-9]{10})(?=[/?#]|$)/i) || [])[1] || "";

export function cleanTitle(t: string) {
  if (/^\s*(amazon(\.in)?|robot check|sign in|log ?in|access denied|just a moment.*|page not found|404.*)\s*$/i.test(String(t || ""))) return "";
  t = String(t || "").replace(/^Amazon\.in\s*:\s*/i, "").replace(/\s*:\s*Amazon\.in.*$/i, "").replace(/^Buy\s+/i, "").replace(/\s+(?:Online|at Best Price).*$/i, "");
  t = t.split(/\s+[|]\s+|\s+[–—-]\s+(?=[A-Z])|,\s/)[0].trim();
  const w = t.split(/\s+/); if (w.length > 8) t = w.slice(0, 8).join(" ");
  return t.replace(/(?:\s+(?:for|with|and|of|the|in|by|to|-|&))+$/i, "").trim();
}

function extractProduct(html: string, finalUrl: string) {
  let image = "", title = "";
  if (/amazon\./i.test(finalUrl)) {
    const near = (mk: string, re: RegExp, span = 1500) => { const i = html.indexOf(mk); return i < 0 ? null : html.slice(Math.max(0, i - 300), i + span).match(re); };
    const m = near("data-old-hires", /data-old-hires=["'](https:[^"']+)["']/i) || near('"hiRes"', /"hiRes"\s*:\s*"(https:[^"]+)"/i)
      || near('id="landingImage"', /src=["'](https:[^"']+)["']/i) || near('"large"', /"large"\s*:\s*"(https:[^"]+)"/i);
    if (m) image = decode(m[1]).replace(/\._[^/]*_\.(jpg|jpeg|png|webp)$/i, "._SL600_.$1");
    const t = near('id="productTitle"', /id=["']productTitle["'][^>]*>([\s\S]{1,600}?)<\/span>/i, 900); if (t) title = decode(t[1]).replace(/\s+/g, " ").trim();
  }
  if (!image) image = meta(html, "og:image:secure_url", "og:image", "twitter:image", "twitter:image:src");
  if (!title) title = meta(html, "og:title", "twitter:title");
  if (!title) { const t = html.slice(0, 300_000).match(/<title[^>]*>([\s\S]{1,300}?)<\/title>/i); if (t) title = decode(t[1]).replace(/\s+/g, " ").trim(); }
  if (image.startsWith("//")) image = "https:" + image;
  return { image, title: cleanTitle(title) };
}

/** Amazon often shows bots a captcha; its affiliate image widget still gives the photo from the ASIN */
async function amazonImage(asin: string) {
  if (!asin) return "";
  try {
    const r = await fetch(`https://ws-in.amazon-adsystem.com/widgets/q?_encoding=UTF8&ASIN=${asin}&Format=_SL600_&ID=AsinImage&MarketPlace=IN&ServiceVersion=20070822&WS=1`, { redirect: "follow", headers: { "User-Agent": UA } });
    try { await r.body?.cancel(); } catch {}
    if (r.ok && /image\/(jpe?g|png|webp)/.test(r.headers.get("content-type") || "") && /media-amazon|images-amazon/.test(r.url)) return r.url;
  } catch {}
  return "";
}

export async function productDetails(url: string): Promise<{ name: string; image: string; brand: string; store: string }> {
  let name = "", image = "";
  try {
    const p = await readPage(url), info = extractProduct(p.html, p.finalUrl);
    name = info.title; image = info.image;
    if (!image && /amazon\.|amzn/i.test(p.finalUrl + url)) image = await amazonImage(asinOf(p.finalUrl) || asinOf(url));
  } catch {}
  return { name, image, brand: guessBrand(url), store: storeOf(url) };
}

function titleFromCaption(caption: string) {
  const line = String(caption || "").split("\n").map(s => s.trim()).find(s => s.replace(/[#@][\w.]+/g, "").replace(/[^\p{L}\p{N}]+/gu, "").length > 3) || "";
  let t = line.replace(/#\w+/g, "").replace(/@[\w.]+/g, "").replace(/\s+/g, " ").trim();
  const w = t.split(" "); if (w.length > 9) t = w.slice(0, 9).join(" ") + "…";
  return t;
}
export async function postDetails(code: string): Promise<{ cover: string; title: string }> {
  for (const u of [`https://www.instagram.com/p/${code}/embed/captioned/`, `https://www.instagram.com/reel/${code}/`]) {
    try {
      const { html } = await readPage(u, 600_000);
      const img = html.match(/class=["'][^"']*EmbeddedMediaImage[^"']*["'][^>]*src=["']([^"']+)["']/i) || html.match(/<img[^>]+src=["']([^"']+)["'][^>]*class=["'][^"']*EmbeddedMediaImage/i)
        || html.match(/"display_url"\s*:\s*"([^"]+)"/i) || html.match(/"thumbnail_src"\s*:\s*"([^"]+)"/i);
      const cover = img ? decode(img[1]) : meta(html, "og:image");
      let caption = "";
      const c = html.match(/class=["']Caption["'][^>]*>([\s\S]*?)<div class=["']CaptionComments/i) || html.match(/class=["']Caption["'][^>]*>([\s\S]{0,3000}?)<\/div>/i);
      if (c) caption = decode(c[1].replace(/<a[^>]*class=["']CaptionUsername["'][^>]*>[\s\S]*?<\/a>/i, "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, ""));
      if (!caption) caption = meta(html, "og:description", "description").replace(/^.*?on Instagram:\s*"?/i, "").replace(/"\s*$/, "");
      if (cover || caption) return { cover, title: titleFromCaption(caption) };
    } catch {}
  }
  return { cover: "", title: "" };
}
/** when an Instagram code was posted (the code encodes it) */
const fromMediaId = (id: bigint) => { const ms = Number(id >> 23n) + 1314220021721; return ms > 1.3e12 && ms < Date.now() + 864e5 ? new Date(ms).toISOString() : null; };
/** when an Instagram link was posted, from the link itself: reel / post code, or a story's media id (story_media_id=… or /stories/<user>/<id>) */
export function postedAtFromUrl(url?: string | null): string | null {
  const u = String(url || ""), code = (u.match(/instagram\.com\/(?:[\w.]+\/)?(?:reel|reels|p|tv)\/([A-Za-z0-9_-]{5,})/i) || [])[1];
  if (code) return postedAtFromCode(code);
  const id = (u.match(/[?&]story_media_id=(\d{15,})/) || u.match(/\/stories\/[\w.]+\/(\d{15,})/) || [])[1];
  try { return id ? fromMediaId(BigInt(id)) : null; } catch { return null; }
}

export function postedAtFromCode(code: string): string | null {
  try {
    const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let n = 0n; for (const ch of code.slice(0, 11)) { const i = A.indexOf(ch); if (i < 0) return null; n = n * 64n + BigInt(i); }
    const ms = Number(n >> 23n) + 1314220021721; return ms > 1.3e12 && ms < Date.now() + 864e5 ? new Date(ms).toISOString() : null;
  } catch { return null; }
}

/** keyword rules: the keyword that appears LAST in the name wins (the thing a product is usually comes last); themes add on top */
export function guessCategories(text: string, cats: { id: string; parent_id: string | null; is_theme: number; keywords: string[] }[]) {
  const norm = (v: string) => " " + String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() + " ";
  const n = norm(text); let best: { id: string; end: number; len: number } | null = null;
  for (const c of cats) {
    if (c.is_theme || cats.some(x => x.parent_id === c.id)) continue;
    for (const k of c.keywords) { const key = norm(k), at = n.lastIndexOf(key); if (at < 0) continue; const end = at + key.length;
      if (!best || end > best.end || (end === best.end && key.length > best.len)) best = { id: c.id, end, len: key.length }; }
  }
  const out = best ? [best.id] : [];
  for (const c of cats) if (c.is_theme && c.keywords.some(k => n.includes(norm(k)))) out.push(c.id);
  return out;
}
