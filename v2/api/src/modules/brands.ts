// Brands: who we work with or feature. A brand has many deals and many products.
import { z } from "zod";
import { router } from "../app.ts";
import { Db, now, slugify } from "../lib/db.ts";
import { AppError, body, idParam, notFound, opt, zDay, zText } from "../lib/http.ts";
import { bustPublic, dropMedia, logEvent, mediaUrl, putMedia, saveImageFromUrl } from "../lib/core.ts";

export interface BrandRow {
  id: number; slug: string; name: string; number: string | null; instagram: string | null; website: string | null; ad_library: string | null;
  landing_url: string | null; go_code: string | null; logo_key: string | null; followers: number | null;
  coupon_code: string | null; coupon_offer: string | null; coupon_until: string | null; notes: string | null;
  legal_name: string | null; address: string | null; gstin: string | null; billing_email: string | null; phone: string | null; email: string | null; payment_days: number | null; created_at: string; updated_at: string;
}

export const igUrl = (v?: string | null) => { const h = String(v || "").trim().replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").split(/[/?#]/)[0]; return h ? `https://www.instagram.com/${h}/` : null; };
/** where the tracked link sends people */
export const brandTarget = (b: Pick<BrandRow, "landing_url" | "website" | "instagram">) => b.landing_url || b.website || igUrl(b.instagram);
export const couponOf = (b: Pick<BrandRow, "coupon_code" | "coupon_offer" | "coupon_until">) =>
  b.coupon_code ? { code: b.coupon_code, offer: b.coupon_offer || "", ...(b.coupon_until ? { until: b.coupon_until } : {}) } : null;

export function shapeBrand(b: BrandRow) {
  return { ...b, logo: mediaUrl(b.logo_key), coupon: couponOf(b), target: brandTarget(b) };
}

/** find by name (any case / spacing), or create it */
export async function brandIdFor(db: Db, name: string): Promise<number> {
  const n = name.trim(); if (!n) throw new AppError("Brand name is missing");
  const slug = slugify(n);
  const hit = await db.first<{ id: number }>("SELECT id FROM brands WHERE slug = ? OR lower(name) = lower(?)", slug, n);
  if (hit) return hit.id;
  return db.insert("brands", { slug: await freeSlug(db, slug), name: n, number: await freeNumber(db), created_at: now(), updated_at: now() });
}
async function freeSlug(db: Db, base: string) { let s = base || "brand", k = 2; while (await db.first("SELECT 1 FROM brands WHERE slug = ?", s)) s = `${base}-${k++}`; return s; }
async function freeNumber(db: Db) { for (;;) { const n = String(10000 + Math.floor(Math.random() * 90000)); if (!(await db.first("SELECT 1 FROM brands WHERE number = ?", n))) return n; } }

const BrandIn = z.object({
  name: zText(80).min(1), instagram: opt(zText(200)), website: opt(zText(500)), ad_library: opt(zText(500)), landing_url: opt(zText(500)),
  go_code: opt(z.string().regex(/^[a-z0-9-]{1,40}$/, "lowercase letters, numbers, dashes")), followers: opt(z.number().int().min(0)),
  coupon_code: opt(z.string().trim().max(40).transform(v => v.replace(/\s+/g, "").toUpperCase())), coupon_offer: opt(zText(80)), coupon_until: opt(zDay), notes: opt(zText(4000)),
  legal_name: opt(zText(200)), address: opt(zText(1000)), gstin: opt(zText(20)), billing_email: opt(zText(120)),   // billing details (invoices)
  phone: opt(zText(40)), email: opt(zText(120)), payment_days: opt(z.number().int().min(0).max(365)),   // company mobile / email; invoices due N days after billing
});

export const brands = router()
  .get("/", async c => {
    const rows = await c.var.db.all<BrandRow & { deals: number; products: number }>(
      `SELECT b.*, (SELECT COUNT(*) FROM deals d WHERE d.brand_id = b.id) AS deals, (SELECT COUNT(*) FROM products p WHERE p.brand_id = b.id) AS products
         FROM brands b ORDER BY COALESCE(b.followers, 0) DESC, b.name`);
    return c.json(rows.map(r => ({ ...shapeBrand(r), deals: r.deals, products: r.products })));
  })
  .get("/:id", async c => {
    const b = await c.var.db.first<BrandRow>("SELECT * FROM brands WHERE id = ?", idParam(c)); if (!b) throw notFound("Brand");
    return c.json(shapeBrand(b));
  })
  .post("/", async c => {
    const v = await body(c, BrandIn), db = c.var.db;
    if (await db.first("SELECT 1 FROM brands WHERE lower(name) = lower(?)", v.name)) throw new AppError(`${v.name} already exists`, 409);
    const id = await db.insert("brands", { ...v, slug: await freeSlug(db, slugify(v.name)), number: await freeNumber(db), created_at: now(), updated_at: now() });
    await bustPublic(c.env); return c.json(shapeBrand((await db.first<BrandRow>("SELECT * FROM brands WHERE id = ?", id))!), 201);
  })
  .patch("/:id", async c => {
    const id = idParam(c), v = await body(c, BrandIn.partial()), db = c.var.db;
    if (!(await db.first("SELECT 1 FROM brands WHERE id = ?", id))) throw notFound("Brand");
    if (v.go_code && await db.first("SELECT 1 FROM brands WHERE go_code = ? AND id <> ?", v.go_code, id)) throw new AppError("That link code is taken", 409);
    await db.update("brands", id, { ...v, updated_at: now() });
    await bustPublic(c.env); return c.json(shapeBrand((await db.first<BrandRow>("SELECT * FROM brands WHERE id = ?", id))!));
  })
  .post("/:id/logo", async c => {   // {data: dataURL} | {url: image link — fetched by the server, e.g. an Instagram profile picture} | {remove: true}
    const id = idParam(c), v = await body(c, z.object({ data: z.string().optional(), url: z.string().url().optional(), remove: z.boolean().optional() })), db = c.var.db;
    const b = await db.first<BrandRow>("SELECT * FROM brands WHERE id = ?", id); if (!b) throw notFound("Brand");
    const key = v.remove ? null : v.url ? (await saveImageFromUrl(db, v.url, `logo-${b.slug}`)).slice(7) : await putMedia(db, v.data || "", `logo-${b.slug}`);
    await db.update("brands", id, { logo_key: key, updated_at: now() }); await dropMedia(db, b.logo_key);
    await bustPublic(c.env); return c.json({ logo: mediaUrl(key) });
  })
  .post("/:id/merge", async c => {   // {into: id} — moves its deals, products + POCs, then deletes it
    const from = idParam(c), { into } = await body(c, z.object({ into: z.number().int() })), db = c.var.db;
    if (from === into) throw new AppError("Pick a different brand");
    const a = await db.first<BrandRow>("SELECT * FROM brands WHERE id = ?", from), b = await db.first<BrandRow>("SELECT * FROM brands WHERE id = ?", into);
    if (!a || !b) throw notFound("Brand");
    await db.batch([db.stmt("UPDATE deals SET brand_id = ? WHERE brand_id = ?", into, from), db.stmt("UPDATE products SET brand_id = ? WHERE brand_id = ?", into, from),
      db.stmt("UPDATE pocs SET brand_id = ? WHERE brand_id = ?", into, from),
      db.stmt("UPDATE earnings SET brand_id = ? WHERE brand_id = ?", into, from), db.stmt("UPDATE events SET entity_id = ? WHERE entity_type = 'brand' AND entity_id = ?", into, from),
      db.stmt("DELETE FROM brands WHERE id = ?", from)]);
    await logEvent(db, { on: { type: "brand", id: into }, text: `Merged “${a.name}” into this brand` });
    await bustPublic(c.env); return c.json({ ok: true });
  })
  .delete("/:id", async c => {
    const id = idParam(c), db = c.var.db;
    if (await db.first("SELECT 1 FROM deals WHERE brand_id = ?", id)) throw new AppError("This brand has deals — merge it into another brand instead", 409);
    const b = await db.first<BrandRow>("SELECT logo_key FROM brands WHERE id = ?", id);
    await db.run("UPDATE products SET brand_id = NULL WHERE brand_id = ?", id); await db.run("DELETE FROM brands WHERE id = ?", id); await dropMedia(db, b?.logo_key);
    await bustPublic(c.env); return c.json({ ok: true });
  });
