// Small modules: settings (media kit text, site info, terms template, featured), packages, notes + history, file uploads.
import { z } from "zod";
import { router } from "../app.ts";
import { Db, json } from "../lib/db.ts";
import { AppError, body, idParam, notFound, opt, zMoment, zText } from "../lib/http.ts";
import { bustPublic, dropMedia, historyOf, logEvent, putMedia, type Entity } from "../lib/core.ts";

// ───────────── settings
export const SETTING_KEYS = ["mediakit", "site", "terms_template", "featured", "invoice_profile"] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];
export async function getSetting<T>(db: Db, key: SettingKey, d: T): Promise<T> { const r = await db.first<{ value: string }>("SELECT value FROM settings WHERE key = ?", key); return json(r?.value, d); }
export async function setSetting(db: Db, key: SettingKey, value: unknown) { await db.run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", key, JSON.stringify(value)); }

const SettingSchemas: Record<SettingKey, z.ZodTypeAny> = {
  mediakit: z.record(z.unknown()),                          // free-form page content (tagline, stats, why, guidelines, best reels, orders…)
  site: z.record(z.unknown()),                              // site title, handle, links, form settings
  terms_template: z.string().max(20000),
  featured: z.array(z.number().int()).max(12),             // product ids pinned on the homepage
  invoice_profile: z.object({                               // your details printed on invoices (copied into each invoice when it's issued)
    name: z.string().trim().max(120), address: z.string().max(500).optional(), pan: z.string().trim().max(20).optional(), gstin: z.string().trim().max(20).optional(),
    email: z.string().trim().max(120).optional(), phone: z.string().trim().max(40).optional(), prefix: z.string().trim().max(12).regex(/^[A-Za-z0-9-]*$/, "letters, numbers, dashes").optional(),
    bank: z.object({ account_name: z.string().max(120).optional(), account_number: z.string().max(40).optional(), ifsc: z.string().max(20).optional(), bank_name: z.string().max(120).optional(), branch: z.string().max(120).optional() }).optional(),
    upi: z.string().trim().max(80).optional(), footer: z.string().max(1000).optional(),
  }),
};
export const settings = router()
  .get("/", async c => { const rows = await c.var.db.all<{ key: string; value: string }>("SELECT key, value FROM settings"); return c.json(Object.fromEntries(rows.map(r => [r.key, json(r.value, null)]))); })
  .put("/:key", async c => {
    const key = c.req.param("key") as SettingKey; if (!SETTING_KEYS.includes(key)) throw notFound("Setting");
    const v = await body(c, SettingSchemas[key]); await setSetting(c.var.db, key, v); await bustPublic(c.env); return c.json(v);
  });

// ───────────── packages (the media kit's priced offers; a deal that picks one gets its deliverables)
const PackageIn = z.object({ audience: z.enum(["public", "private", "ugc"]), name: zText(120).min(1), price: opt(zText(40)), items: z.array(zText(300)).max(30).default([]),
  deliverables: z.array(z.object({ kind: z.enum(["reel", "post", "story", "other"]), qty: z.number().int().min(1).max(30), label: opt(zText(120)) })).max(20).default([]), position: z.number().int().optional() });
const shapePkg = (p: any) => ({ ...p, items: json(p.items, []), deliverables: json(p.deliverables, []) });
export const packages = router()
  .get("/", async c => c.json((await c.var.db.all("SELECT * FROM packages ORDER BY audience, position, id")).map(shapePkg)))
  .post("/", async c => { const v = await body(c, PackageIn), db = c.var.db;
    const id = await db.insert("packages", { ...v, items: JSON.stringify(v.items), deliverables: JSON.stringify(v.deliverables) }); await bustPublic(c.env);
    return c.json(shapePkg(await db.first("SELECT * FROM packages WHERE id = ?", id)), 201); })
  .patch("/:id", async c => { const id = idParam(c), v = await body(c, PackageIn.partial()), db = c.var.db;
    await db.update("packages", id, { ...v, ...(v.items ? { items: JSON.stringify(v.items) } : {}), ...(v.deliverables ? { deliverables: JSON.stringify(v.deliverables) } : {}) });
    await bustPublic(c.env); return c.json(shapePkg(await db.first("SELECT * FROM packages WHERE id = ?", id))); })
  .delete("/:id", async c => { await c.var.db.run("DELETE FROM packages WHERE id = ?", idParam(c)); await bustPublic(c.env); return c.json({ ok: true }); });

// ───────────── history + notes, on any entity
const ENTITIES = ["deal", "concept", "brand", "product", "earning", "reel", "agency", "lead"] as const;
const TABLE: Record<Entity, string> = { deal: "deals", concept: "concepts", brand: "brands", product: "products", earning: "earnings", reel: "reels", agency: "agencies", lead: "leads" };
const parseRef = (s?: string) => { const m = String(s || "").match(/^(\w+):(\d+)$/); if (!m || !(ENTITIES as readonly string[]).includes(m[1])) throw new AppError("entity as type:id, e.g. deal:12"); return { type: m[1] as Entity, id: +m[2] }; };

export const events = router()
  .get("/", async c => c.json(await historyOf(c.var.db, parseRef(c.req.query("entity")))))
  .post("/", async c => {   // a note, with up to 6 photos / PDFs (data URLs)
    const v = await body(c, z.object({ entity: z.string(), text: zText(500).default(""), at: opt(zMoment), files: z.array(z.string()).max(6).default([]) })), db = c.var.db;
    const ref = parseRef(v.entity);
    if (!(await db.first(`SELECT 1 FROM ${TABLE[ref.type]} WHERE id = ?`, ref.id))) throw notFound("That item");
    const keys: string[] = []; for (const f of v.files) keys.push(await putMedia(db, f, `note-${ref.type}${ref.id}`));
    const text = v.text.trim() || (keys.length ? (keys.every(k => k.endsWith(".pdf")) ? "📄 PDF" : "📎 Photo" + (keys.length > 1 ? "s" : "")) : "");
    if (!text) throw new AppError("Write what happened or attach a file");
    // a note on a collab's concept shows on the deal too
    const also = ref.type === "concept" ? await db.first<{ deal_id: number | null }>("SELECT deal_id FROM concepts WHERE id = ?", ref.id) : null;
    const id = await logEvent(db, { on: ref, also: also?.deal_id ? { type: "deal", id: also.deal_id } : null, kind: "note", text, at: v.at ?? undefined, files: keys });
    return c.json({ id }, 201);
  })
  .delete("/:id", async c => {   // only your own notes; system lines stay
    const id = idParam(c), db = c.var.db, e = await db.first<{ kind: string }>("SELECT kind FROM events WHERE id = ?", id);
    if (!e) throw notFound("Note"); if (e.kind !== "note") throw new AppError("Only notes can be deleted", 409);
    const files = await db.all<{ media_key: string }>("SELECT media_key FROM event_files WHERE event_id = ?", id);
    await db.run("DELETE FROM events WHERE id = ?", id); for (const f of files) await dropMedia(db, f.media_key);
    return c.json({ ok: true });
  });

// ───────────── uploads used by editors (product photos, reel covers): returns /media/<key>
export const media = router()
  .post("/", async c => { const v = await body(c, z.object({ data: z.string(), prefix: z.string().regex(/^[a-z0-9-]{1,30}$/).default("up") }));
    return c.json({ url: `/media/${await putMedia(c.var.db, v.data, v.prefix)}` }, 201); });
