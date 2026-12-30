// Products: what we link to. Visibility on the website is derived (see visibleProductIds), never stored.
import { z } from "zod";
import { router } from "../app.ts";
import { Db, json, now } from "../lib/db.ts";
import { AppError, body, idParam, notFound, opt, zDay, zText } from "../lib/http.ts";
import { bustPublic, logEvent } from "../lib/core.ts";
import { brandIdFor } from "./brands.ts";
import { flat } from "./categories.ts";
import { guessCategories, productDetails } from "../lib/scrape.ts";

export interface ProductOut {
  id: number; name: string; brand_id: number | null; brand: string | null; hidden: boolean;
  coupon: { code: string; offer: string; until?: string } | null; extra: Record<string, unknown>;
  links: { label: string | null; url: string; image: string | null; price: string | null }[]; categories: string[];
  created_at: string; updated_at: string;
}

/** products as the editors + website see them (links + categories joined) */
export async function readProducts(db: Db, where = "1 = 1", ...args: unknown[]): Promise<ProductOut[]> {
  const rows = await db.all<any>(`SELECT p.*, b.name AS brand,
      (SELECT json_group_array(json_object('label', l.label, 'url', l.url, 'image', l.image, 'price', l.price)) FROM (SELECT * FROM product_links WHERE product_id = p.id ORDER BY position) l) AS links,
      (SELECT json_group_array(category_id) FROM product_categories WHERE product_id = p.id) AS cats
    FROM products p LEFT JOIN brands b ON b.id = p.brand_id WHERE ${where} ORDER BY p.id DESC`, ...args);
  return rows.map(r => ({ id: r.id, name: r.name, brand_id: r.brand_id, brand: r.brand, hidden: !!r.hidden,
    coupon: r.coupon_code ? { code: r.coupon_code, offer: r.coupon_offer || "", ...(r.coupon_until ? { until: r.coupon_until } : {}) } : null,
    extra: json(r.extra, {}), links: json(r.links, []), categories: json(r.cats, []), created_at: r.created_at, updated_at: r.updated_at }));
}

/**
 * Visible on the website = not hidden by hand AND not waiting on content.
 * Waiting = attached to a concept that isn't posted yet, and on no posted reel.
 */
export async function visibleProductIds(db: Db): Promise<Set<number>> {
  const rows = await db.all<{ id: number }>(`SELECT p.id FROM products p WHERE p.hidden = 0 AND NOT (
      EXISTS (SELECT 1 FROM concept_products cp JOIN concepts c ON c.id = cp.concept_id WHERE cp.product_id = p.id AND c.status NOT IN ('posted', 'dropped'))
      AND NOT EXISTS (SELECT 1 FROM reel_products rp WHERE rp.product_id = p.id))`);
  return new Set(rows.map(r => r.id));
}

const LinkIn = z.object({ label: opt(zText(60)), url: z.string().trim().url().max(1000), image: opt(zText(1000)), price: opt(zText(40)) });
const ProductIn = z.object({
  name: zText(200).min(1), brand: opt(zText(80)), hidden: z.boolean().optional(),
  coupon_code: opt(z.string().trim().max(40).transform(v => v.replace(/\s+/g, "").toUpperCase())), coupon_offer: opt(zText(80)), coupon_until: opt(zDay),
  links: z.array(LinkIn).min(1).max(12), categories: z.array(z.string()).max(20).default([]), extra: z.record(z.unknown()).optional(),
});
type ProductInT = z.infer<typeof ProductIn>;

async function save(db: Db, id: number | null, v: Partial<ProductInT>) {
  const brand_id = v.brand === undefined ? undefined : v.brand ? await brandIdFor(db, v.brand) : null;
  const cols: Record<string, unknown> = { updated_at: now() };
  for (const k of ["name", "hidden", "coupon_code", "coupon_offer", "coupon_until"] as const) if (k in v) cols[k] = (v as any)[k] ?? null;
  if (brand_id !== undefined) cols.brand_id = brand_id;
  if (v.extra) cols.extra = JSON.stringify(v.extra);
  if (id == null) id = await db.insert("products", { ...cols, created_at: now() }); else await db.update("products", id, cols);
  const st = [];
  if (v.links) st.push(db.stmt("DELETE FROM product_links WHERE product_id = ?", id), ...v.links.map((l, i) => db.stmt("INSERT INTO product_links (product_id, position, label, url, image, price) VALUES (?, ?, ?, ?, ?, ?)", id, i, l.label ?? null, l.url, l.image ?? null, l.price ?? null)));
  if (v.categories) {
    const known = new Set((await flat(db)).map(c => c.id)), bad = v.categories.filter(c => !known.has(c));
    if (bad.length) throw new AppError(`Unknown category: ${bad.join(", ")}`);
    st.push(db.stmt("DELETE FROM product_categories WHERE product_id = ?", id), ...v.categories.map(cid => db.stmt("INSERT INTO product_categories (product_id, category_id) VALUES (?, ?)", id, cid)));
  }
  await db.batch(st);
  return id;
}

export const products = router()
  .get("/", async c => {
    const db = c.var.db, [list, vis] = await Promise.all([readProducts(db), visibleProductIds(db)]);
    return c.json(list.map(p => ({ ...p, visible: vis.has(p.id) })));
  })
  .get("/:id", async c => {
    const db = c.var.db, id = idParam(c), [p] = await readProducts(db, "p.id = ?", id); if (!p) throw notFound("Product");
    return c.json({ ...p, visible: (await visibleProductIds(db)).has(id) });
  })
  .post("/details", async c => {   // {url} → name, photo, brand guess, categories guess (fills the new-product form)
    const { url } = await body(c, z.object({ url: z.string().url() }));
    const d = await productDetails(url);
    return c.json({ ...d, categories: d.name ? guessCategories(d.name, await flat(c.var.db)) : [] });
  })
  .post("/", async c => {
    const v = await body(c, ProductIn), db = c.var.db, id = await save(db, null, v);
    await logEvent(db, { on: { type: "product", id }, text: "➕ Added" }); await bustPublic(c.env);
    return c.json((await readProducts(db, "p.id = ?", id))[0], 201);
  })
  .patch("/:id", async c => {
    const id = idParam(c), v = await body(c, ProductIn.partial()), db = c.var.db;
    if (!(await db.first("SELECT 1 FROM products WHERE id = ?", id))) throw notFound("Product");
    await save(db, id, v); await bustPublic(c.env);
    return c.json((await readProducts(db, "p.id = ?", id))[0]);
  })
  .delete("/:id", async c => {
    const id = idParam(c), db = c.var.db;
    if (await db.first("SELECT 1 FROM deal_items WHERE product_id = ?", id)) await db.run("UPDATE deal_items SET product_id = NULL WHERE product_id = ?", id);
    await db.run("DELETE FROM products WHERE id = ?", id); await bustPublic(c.env); return c.json({ ok: true });
  });
