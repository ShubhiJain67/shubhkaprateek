// What the public pages read and send: website data, media kit, enquiry form, click counter, tracked links, brand reports.
import { z } from "zod";
import { router } from "../app.ts";
import { Db, now, today } from "../lib/db.ts";
import { body, notFound, zText } from "../lib/http.ts";
import { cached } from "../lib/core.ts";
import { brandTarget, couponOf, igUrl, type BrandRow } from "../modules/brands.ts";
import { readTree } from "../modules/categories.ts";
import { readProducts, visibleProductIds } from "../modules/products.ts";
import { readReels } from "../modules/reels.ts";
import { createDeal, stagesFor, type DealRow } from "../modules/deals.ts";
import { getSetting } from "../modules/content.ts";

const SITE = (env: { SITE_URL?: string }) => env.SITE_URL || "https://shubhkaprateek.com";
const liveCoupon = (c: { until?: string } | null) => (c && (!c.until || c.until >= today()) ? c : null);

// ───────────── the website
export async function siteData(db: Db) {
  const [categories, all, vis, reels, brands, featured, site] = await Promise.all([readTree(db), readProducts(db), visibleProductIds(db), readReels(db, "r.on_site = 1 AND r.kind = 'reel'"),
    db.all<BrandRow>("SELECT * FROM brands"), getSetting<number[]>(db, "featured", []), getSetting(db, "site", {})]);
  const byId = new Map(brands.map(b => [b.id, b]));
  const products = all.filter(p => vis.has(p.id)).map(p => { const b = p.brand_id ? byId.get(p.brand_id) : null;
    return { id: p.id, name: p.name, brand: p.brand, links: p.links, categories: p.categories, coupon: liveCoupon(p.coupon) || (b ? liveCoupon(couponOf(b)) : null), added: p.created_at }; });
  const shown = new Set(products.map(p => p.id));
  return {
    site, featured: featured.filter(id => shown.has(id)), categories, products,
    reels: reels.map(r => ({ id: r.id, code: r.ig_code, url: r.url, title: r.title, cover: r.cover, posted_at: r.posted_at, products: r.product_ids.filter(id => shown.has(id)) })),
    brands: brands.filter(b => b.go_code || b.coupon_code).map(b => ({ name: b.name, ...(b.go_code && brandTarget(b) ? { go: b.go_code } : {}), ...(liveCoupon(couponOf(b)) ? { coupon: liveCoupon(couponOf(b)) } : {}) })),
  };
}

// ───────────── the media kit
export async function mediakitData(db: Db) {
  const content = await getSetting<Record<string, any>>(db, "mediakit", {});
  const pk = await db.all<any>("SELECT * FROM packages ORDER BY position, id");
  const pkg = (a: string) => pk.filter(p => p.audience === a).map(p => ({ name: p.name, price: p.price, items: JSON.parse(p.items || "[]") }));
  const deals = await db.all<DealRow & { brand: string; b_instagram: string | null; logo_key: string | null }>(
    "SELECT d.*, b.name AS brand, b.instagram AS b_instagram, b.logo_key FROM deals d JOIN brands b ON b.id = d.brand_id WHERE d.status IN ('confirmed','closed','hold')");
  const stages = await stagesFor(db, deals);
  const posted = await db.all<{ deal_id: number; ig_code: string; url: string; cover: string | null; views: number | null; kind: string }>(
    "SELECT c.deal_id, r.ig_code, r.url, r.cover, r.views, r.kind FROM reels r JOIN concepts c ON c.id = r.concept_id WHERE c.deal_id IS NOT NULL ORDER BY r.posted_at DESC");
  const logo = (d: { logo_key: string | null }) => (d.logo_key ? `/media/${d.logo_key}` : null);
  const brandEntry = (d: (typeof deals)[number]) => ({ name: d.brand, link: igUrl(d.b_instagram || d.instagram), logo: logo(d) });
  const order = (list: string[], key: string) => (list || []).indexOf(key) < 0 ? 1e6 : list.indexOf(key);
  const collabs = deals.filter(d => d.show_in_kit && d.pitched_reel_id == null).flatMap(d => posted.filter(p => p.deal_id === d.id && p.kind === "reel" && p.ig_code)
    .map(p => ({ brand: d.brand, code: p.ig_code, url: p.url, cover: p.cover, views: d.kit_views || (p.views ? String(p.views) : "") })))
    .sort((a, b) => order(content.collabOrder, a.code) - order(content.collabOrder, b.code));
  const uniq = <T extends { name: string }>(l: T[]) => l.filter((x, i) => l.findIndex(y => y.name.toLowerCase() === x.name.toLowerCase()) === i);
  const worked = uniq(deals.filter(d => posted.some(p => p.deal_id === d.id)).map(brandEntry)).sort((a, b) => order(content.brandOrder, a.name) - order(content.brandOrder, b.name));
  const current = uniq(deals.filter(d => d.status === "confirmed" && !stages.get(d.id)!.delivered).map(brandEntry)).filter(b => !worked.some(w => w.name === b.name));
  const best: string[] = (content.bestReels || []).map((r: any) => r.code).filter(Boolean);
  const covers = best.length ? Object.fromEntries((await db.all<{ ig_code: string; cover: string }>(`SELECT ig_code, cover FROM reels WHERE ig_code IN (${best.map(() => "?").join(",")}) AND cover IS NOT NULL`, ...best)).map(r => [r.ig_code, r.cover])) : {};
  return { ...content, packages: pkg("public"), privatePackages: pkg("private"), ugcPackages: pkg("ugc"), collabs, brands: worked, current, covers };
}

// ───────────── brand report (the page we send a brand: /brand?b=<number>)
async function brandReport(db: Db, site: string, number: string, days: number) {
  const b = await db.first<BrandRow>("SELECT * FROM brands WHERE number = ?", number); if (!b) throw notFound("Brand");
  const vis = await visibleProductIds(db), prods = (await readProducts(db, "p.brand_id = ?", b.id)).filter(p => vis.has(p.id)), ids = prods.map(p => p.id);
  const reels = ids.length ? await readReels(db, `r.kind = 'reel' AND r.id IN (SELECT reel_id FROM reel_products WHERE product_id IN (${ids.map(() => "?").join(",")}))`, ...ids) : [];
  const tree = await readTree(db), catName = new Map(tree.flatMap(c => [[c.id, c.name] as const, ...c.sub.map(s => [s.id, s.name] as const)]));
  const since = days ? new Date(Date.now() + 5.5 * 3600e3 - (days - 1) * 864e5).toISOString().slice(0, 10) : "0000";
  const items = [...ids.map(i => "p:" + i), ...reels.map(r => "r:" + r.ig_code), "b:" + b.id];
  const rows = await db.all<{ kind: string; item: string; src: string; n: number }>(`SELECT kind, item, src, SUM(n) AS n FROM hits WHERE day >= ? AND item IN (${items.map(() => "?").join(",")}) GROUP BY kind, item, src`, since, ...items);
  const first = await db.first<{ d: string }>("SELECT MIN(day) AS d FROM hits");
  const pOut = prods.map(p => { const mine = rows.filter(r => r.item === "p:" + p.id), n = (k: string) => mine.filter(r => r.kind === k).reduce((t, r) => t + r.n, 0);
    return { id: p.id, name: p.name, image: p.links.map(l => l.image).find(Boolean) || "", link: p.links[0]?.url || "", page: `${site}/product/${p.id}`, categories: p.categories.map(c => catName.get(c) || c),
      reels: reels.filter(r => r.product_ids.includes(p.id)).length, buy: n("buy"), buyPage: n("buy_page"), go: n("go"), views: n("view"), coupon: n("coupon"),
      from: Object.fromEntries(mine.filter(r => r.kind === "go").map(r => [r.src, r.n])) }; });
  const go = rows.filter(r => r.item === "b:" + b.id && r.kind === "go");
  return { brand: b.name, days, since: first?.d, products: pOut,
    reels: reels.map(r => ({ code: r.ig_code, title: r.title, cover: r.cover, views: rows.filter(x => x.item === "r:" + r.ig_code && x.kind === "view").reduce((t, x) => t + x.n, 0) })),
    page: b.go_code ? { link: `${site}/go/${b.go_code}`, clicks: go.reduce((t, r) => t + r.n, 0), from: Object.fromEntries(go.map(r => [r.src, r.n])) } : null, updated: now() };
}

// ───────────── click counter
const BOTS = /bot|crawl|spider|slurp|preview|facebookexternalhit|meta-externalagent|whatsapp|telegram|slack|discord|twitter|linkedin|embedly|curl|wget|python|headless/i;
const srcOf = (s: unknown) => String(s || "").toLowerCase().replace(/[^a-z0-9 _.-]/g, "").trim().slice(0, 40) || "direct";
export async function countHit(db: Db, kind: string, item: string, src: unknown) {
  await db.run("INSERT INTO hits (day, kind, item, src, n) VALUES (?, ?, ?, ?, 1) ON CONFLICT (day, kind, item, src) DO UPDATE SET n = n + 1", today(), kind, item, srcOf(src));
}

const EnquiryIn = z.object({ brand: z.string().trim().min(1).max(80), email: z.string().trim().email().max(120), instagram: zText(200).optional(), package: zText(120).optional(),
  message: zText(4000).optional(), phone: zText(40).optional(), name: zText(80).optional(), type: z.enum(["collab", "ugc", "pr", "campaign", "shoutout"]).optional(),
  link: zText(1000).optional(), via: z.enum(["mediakit", "collab", "ugc"]).optional(), botcheck: z.boolean().optional() /* honeypot: real people never tick it */ });

export const publicApi = router()
  .get("/site", async c => c.body(await cached(c.env, "public:site", 600, () => siteData(c.var.db)), 200, { "Content-Type": "application/json", "Cache-Control": "public, max-age=30" }))
  .get("/mediakit", async c => c.body(await cached(c.env, "public:mediakit", 600, () => mediakitData(c.var.db)), 200, { "Content-Type": "application/json", "Cache-Control": "no-cache" }))
  .get("/brand/:number", async c => {
    const days = [0, 1, 2, 3, 4, 5, 6, 7, 15, 30].includes(+(c.req.query("days") ?? 7)) ? +(c.req.query("days") ?? 7) : 7, n = c.req.param("number");
    if (!/^\d{5}$/.test(n)) throw notFound("Brand");
    const key = `report:${n}:${days}`, build = () => brandReport(c.var.db, SITE(c.env), n, days);
    return c.body(c.req.query("fresh") ? JSON.stringify(await build()) : await cached(c.env, key, 3600, build), 200, { "Content-Type": "application/json", "X-Robots-Tag": "noindex", "Cache-Control": "no-store" });
  })
  .post("/hit", async c => {   // {k: buy|buy_page|go|view|coupon, i: p:<id>|r:<code>, f: source}
    try { const h = JSON.parse((await c.req.text()).slice(0, 500));
      const kind = ["buy", "buy_page", "go", "view", "coupon"].includes(h.k) ? h.k : "", item = /^(p:\d{1,6}|r:[A-Za-z0-9_-]{5,20})$/.test(h.i || "") ? h.i : "";
      if (kind && item && !BOTS.test(c.req.header("User-Agent") || "")) await countHit(c.var.db, kind, item, h.f); } catch {}
    return c.body(null, 204);
  })
  .post("/enquiry", async c => {   // the media kit form → a new deal (brand found or created)
    const v = await body(c, EnquiryIn); if (v.botcheck) return c.json({ ok: true });
    const id = await createDeal(c.var.db, { brand: v.brand, email: v.email, instagram: v.instagram ?? null, package: v.package || null, type: v.type ?? (v.via === "ugc" ? "ugc" : "collab"), source: "mediakit",
      message: v.message ?? null, items: v.link ? [{ url: v.link, name: null, worth: null }] : undefined,
      contacts: v.name || v.phone ? [{ name: v.name ?? null, phone: v.phone ?? null, email: v.email }] : undefined }, `Enquiry from /${v.via || "mediakit"}`);
    return c.json({ ok: true, id }, 201);
  });

/** shubhkaprateek.com/go/<code>?from=bio → counts the click, then sends them to the brand */
export const goLink = router().get("/:code", async c => {
  const code = c.req.param("code").toLowerCase(), site = SITE(c.env);
  const b = /^[a-z0-9-]{1,40}$/.test(code) ? await c.var.db.first<BrandRow>("SELECT * FROM brands WHERE go_code = ?", code) : null;
  const to = b ? brandTarget(b) : null; if (!b || !to) return c.redirect(site + "/", 302);
  if (!BOTS.test(c.req.header("User-Agent") || "")) await countHit(c.var.db, "go", "b:" + b.id, c.req.query("from"));
  return c.body(null, 302, { Location: to, "Cache-Control": "no-store", "Referrer-Policy": "origin" });
});

