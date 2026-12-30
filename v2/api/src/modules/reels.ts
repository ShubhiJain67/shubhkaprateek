// Reels: anything live on Instagram (kind reel / post / story). Usually made by posting a concept; can be added from a link.
import { z } from "zod";
import { router } from "../app.ts";
import { Db, json, now, today } from "../lib/db.ts";
import { AppError, body, idParam, notFound, opt, zMoment, zText } from "../lib/http.ts";
import { bustPublic, saveImageFromUrl } from "../lib/core.ts";
import { igCode, type ContentKind } from "../domain/concept-flow.ts";
import { postDetails, postedAtFromCode } from "../lib/scrape.ts";

export interface ReelOut {
  id: number; kind: ContentKind; ig_code: string | null; url: string; concept_id: number | null; title: string | null; cover: string | null;
  posted_at: string | null; views: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null; stats_at: string | null;
  on_site: boolean; product_ids: number[]; extra: Record<string, unknown>;
}

export async function readReels(db: Db, where = "1 = 1", ...args: unknown[]): Promise<ReelOut[]> {
  const rows = await db.all<any>(`SELECT r.*, (SELECT json_group_array(product_id) FROM (SELECT product_id FROM reel_products WHERE reel_id = r.id ORDER BY position)) AS pids
    FROM reels r WHERE ${where} ORDER BY COALESCE(r.posted_at, r.created_at) DESC`, ...args);
  return rows.map(r => ({ ...r, on_site: !!r.on_site, product_ids: json(r.pids, []), extra: json(r.extra, {}) }));
}

export const canonicalUrl = (kind: ContentKind, url: string) => { const c = igCode(url); return c ? `https://www.instagram.com/${kind === "post" ? "p" : "reel"}/${c}/` : url.trim(); };

/** make (or update) the reel for a link. Used by concept posting and by "add from link". */
export async function upsertReel(db: Db, r: { kind: ContentKind; url: string; concept_id?: number | null; product_ids?: number[]; posted_at?: string | null; title?: string | null; fetch?: boolean }) {
  const code = igCode(r.url), url = canonicalUrl(r.kind, r.url);
  const existing = await db.first<{ id: number; title: string | null; cover: string | null }>(code ? "SELECT id, title, cover FROM reels WHERE ig_code = ?" : "SELECT id, title, cover FROM reels WHERE url = ?", code ?? url);
  // an existing reel keeps its Instagram title; a new one takes Instagram's caption, else the given title
  let title = existing?.title ?? null, cover = existing?.cover ?? null;
  if (code && r.fetch !== false && (!title || !cover)) { const d = await postDetails(code); title ||= d.title || null;
    if (!cover && d.cover) cover = await saveImageFromUrl(db, d.cover, `cover-${code}`).catch(() => null); }
  const posted_at = r.posted_at ?? (code ? postedAtFromCode(code) : null) ?? now();
  const cols = { kind: r.kind, ig_code: code, url, title, cover, posted_at, on_site: r.kind === "reel" ? 1 : 0, updated_at: now(), ...(r.concept_id !== undefined ? { concept_id: r.concept_id } : {}) };
  let id: number;
  if (existing) { id = existing.id; await db.update("reels", id, cols); }
  else id = await db.insert("reels", { ...cols, created_at: now() });
  title ||= r.title ?? null; if (title !== (existing?.title ?? null)) await db.update("reels", id, { title });
  // products: given ones are added to what the reel already has (never wiped by an empty list)
  if (r.product_ids?.length) { const have = (await db.all<{ product_id: number }>("SELECT product_id FROM reel_products WHERE reel_id = ? ORDER BY position", id)).map(x => x.product_id);
    await setReelProducts(db, id, [...have, ...r.product_ids]); }
  return id;
}
export async function setReelProducts(db: Db, reelId: number, ids: number[]) {
  const uniq = [...new Set(ids)];
  await db.batch([db.stmt("DELETE FROM reel_products WHERE reel_id = ?", reelId), ...uniq.map((p, i) => db.stmt("INSERT INTO reel_products (reel_id, product_id, position) VALUES (?, ?, ?)", reelId, p, i))]);
}

const zKind = z.enum(["reel", "post", "story"]);
const ReelPatch = z.object({
  title: opt(zText(200)), cover: opt(zText(1000)), on_site: z.boolean().optional(), posted_at: opt(zMoment), product_ids: z.array(z.number().int()).max(40).optional(),
  views: opt(z.number().int().min(0)), likes: opt(z.number().int().min(0)), comments: opt(z.number().int().min(0)), shares: opt(z.number().int().min(0)), saves: opt(z.number().int().min(0)),
});

export const reels = router()
  .get("/", async c => c.json(await readReels(c.var.db)))
  .get("/:id", async c => { const [r] = await readReels(c.var.db, "r.id = ?", idParam(c)); if (!r) throw notFound("Reel"); return c.json(r); })
  .post("/from-url", async c => {   // a reel that didn't come from a concept (e.g. posted before v2)
    const v = await body(c, z.object({ url: z.string().url(), kind: zKind.default("reel"), product_ids: z.array(z.number().int()).max(40).default([]), posted_at: opt(zMoment) }));
    if (v.kind !== "story" && !igCode(v.url)) throw new AppError("Paste the Instagram link of the reel or post");
    const id = await upsertReel(c.var.db, v); await bustPublic(c.env);
    return c.json((await readReels(c.var.db, "r.id = ?", id))[0], 201);
  })
  .patch("/:id", async c => {
    const id = idParam(c), { product_ids, ...v } = await body(c, ReelPatch), db = c.var.db;
    if (!(await db.first("SELECT 1 FROM reels WHERE id = ?", id))) throw notFound("Reel");
    const stats = ["views", "likes", "comments", "shares", "saves"].some(k => k in v);
    await db.update("reels", id, { ...v, ...(stats ? { stats_at: now() } : {}), updated_at: now() });
    if (product_ids) await setReelProducts(db, id, product_ids);
    if (v.posted_at) {   // a corrected posting time: its concept's post date and its "Posted" history line follow
      const r = await db.first<{ concept_id: number | null; url: string }>("SELECT concept_id, url FROM reels WHERE id = ?", id);
      if (r?.concept_id) {
        await db.run("UPDATE concepts SET post_on = ?, updated_at = ? WHERE id = ? AND status = 'posted'", today(new Date(v.posted_at)), now(), r.concept_id);
        await db.run("UPDATE events SET at = ? WHERE entity_type = 'concept' AND entity_id = ? AND kind = 'status' AND text LIKE ?", v.posted_at, r.concept_id, "%🚀 Posted%");
      }
    }
    await bustPublic(c.env); return c.json((await readReels(db, "r.id = ?", id))[0]);
  })
  .post("/:id/refresh", async c => {   // re-read cover + title from Instagram
    const id = idParam(c), db = c.var.db, r = await db.first<{ ig_code: string | null }>("SELECT ig_code FROM reels WHERE id = ?", id);
    if (!r?.ig_code) throw new AppError("No Instagram code on this one");
    const d = await postDetails(r.ig_code); if (!d.cover && !d.title) throw new AppError("Instagram didn't answer — try again in a bit");
    const cover = d.cover ? await saveImageFromUrl(db, d.cover, `cover-${r.ig_code}`).catch(() => null) : null;   // our own copy: Instagram's links expire
    await db.update("reels", id, { ...(cover ? { cover } : {}), ...(d.title ? { title: d.title } : {}), updated_at: now() });
    await bustPublic(c.env); return c.json((await readReels(db, "r.id = ?", id))[0]);
  })
  .delete("/:id", async c => {
    const id = idParam(c), db = c.var.db;
    if (await db.first("SELECT 1 FROM reels WHERE id = ? AND concept_id IS NOT NULL", id)) throw new AppError("This came from a concept — reopen the concept instead", 409);
    await db.run("DELETE FROM reels WHERE id = ?", id); await bustPublic(c.env); return c.json({ ok: true });
  });
