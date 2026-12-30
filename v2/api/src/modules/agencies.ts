// Agencies (they bring us brand deals) and POCs — the people we talk to, at a brand or at an agency.
import { z } from "zod";
import { router } from "../app.ts";
import { Db, now } from "../lib/db.ts";
import { AppError, body, idParam, notFound, opt, zText } from "../lib/http.ts";
import { dropMedia, logEvent, mediaUrl, putMedia, saveImageFromUrl } from "../lib/core.ts";

export interface AgencyRow { id: number; name: string; website: string | null; instagram: string | null; notes: string | null; legal_name: string | null; address: string | null; gstin: string | null; billing_email: string | null; phone: string | null; email: string | null; payment_days: number | null; logo_key: string | null; created_at: string; updated_at: string }
export interface PocRow { id: number; brand_id: number | null; agency_id: number | null; name: string; role: string | null; phone: string | null; email: string | null; instagram: string | null; notes: string | null; created_at: string; updated_at: string }

const shape = <T extends { logo_key: string | null }>(a: T) => ({ ...a, logo: mediaUrl(a.logo_key) });
export async function getAgency(db: Db, id: number) { const a = await db.first<AgencyRow>("SELECT * FROM agencies WHERE id = ?", id); if (!a) throw notFound("Agency"); return shape(a); }
export const pocsOf = (db: Db, where: string, ...args: unknown[]) => db.all<PocRow>(`SELECT * FROM pocs WHERE ${where} ORDER BY name COLLATE NOCASE`, ...args);

const AgencyIn = z.object({ name: zText(80).min(1), website: opt(zText(500)), instagram: opt(zText(200)), notes: opt(zText(4000)),
  legal_name: opt(zText(200)), address: opt(zText(1000)), gstin: opt(zText(20)), billing_email: opt(zText(120)),
  phone: opt(zText(40)), email: opt(zText(120)), payment_days: opt(z.number().int().min(0).max(365)) });
const igHandle = z.string().trim().max(200).transform(v => { const h = v.replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").split(/[/?#]/)[0]; return h ? "@" + h : null; }).nullable().optional();
const PocIn = z.object({ name: zText(80).min(1), role: opt(zText(80)), phone: opt(zText(40)), email: opt(zText(120)), instagram: igHandle, notes: opt(zText(2000)) });

export const agencies = router()
  .get("/", async c => c.json((await c.var.db.all<AgencyRow>(`SELECT a.*, (SELECT COUNT(*) FROM deals d WHERE d.agency_id = a.id) AS deals,
      (SELECT COUNT(*) FROM pocs p WHERE p.agency_id = a.id) AS pocs FROM agencies a ORDER BY a.name COLLATE NOCASE`)).map(shape)))
  .get("/:id", async c => c.json(await getAgency(c.var.db, idParam(c))))
  .post("/", async c => {
    const v = await body(c, AgencyIn), db = c.var.db;
    if (await db.first("SELECT 1 FROM agencies WHERE name = ?", v.name.trim())) throw new AppError("That agency already exists", 409);
    const id = await db.insert("agencies", { ...v, name: v.name.trim(), created_at: now(), updated_at: now() });
    await logEvent(db, { on: { type: "agency", id }, text: "➕ Added" });
    return c.json(await getAgency(db, id), 201);
  })
  .patch("/:id", async c => {
    const id = idParam(c), v = await body(c, AgencyIn.partial()), db = c.var.db; await getAgency(db, id);
    await db.update("agencies", id, { ...v, ...(v.name ? { name: v.name.trim() } : {}), updated_at: now() }); return c.json(await getAgency(db, id));
  })
  .post("/:id/logo", async c => {   // {data: dataURL} | {url: image link, fetched by the server} | {remove: true}
    const id = idParam(c), v = await body(c, z.object({ data: z.string().optional(), url: z.string().url().optional(), remove: z.boolean().optional() })), db = c.var.db;
    const a = await getAgency(db, id), tag = `logo-agency-${id}`;
    const key = v.remove ? null : v.url ? (await saveImageFromUrl(db, v.url, tag)).slice(7) : await putMedia(db, v.data || "", tag);
    await db.update("agencies", id, { logo_key: key, updated_at: now() }); await dropMedia(db, a.logo_key);
    return c.json({ logo: mediaUrl(key) });
  })
  .delete("/:id", async c => {
    const id = idParam(c), db = c.var.db; await getAgency(db, id);
    const n = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM deals WHERE agency_id = ?", id);
    if (n?.n) throw new AppError(`It has ${n.n} deal${n.n === 1 ? "" : "s"} — remove the agency from them first`, 409);
    await db.run("DELETE FROM events WHERE entity_type = 'agency' AND entity_id = ?", id);
    await db.run("DELETE FROM agencies WHERE id = ?", id); return c.json({ ok: true });
  });

/** POCs: GET ?brand_id= | ?agency_id=, POST {brand_id | agency_id, name, …}, PATCH /:id, DELETE /:id */
export const pocs = router()
  .get("/", async c => {
    const b = c.req.query("brand_id"), a = c.req.query("agency_id");
    return c.json(b ? await pocsOf(c.var.db, "brand_id = ?", +b) : a ? await pocsOf(c.var.db, "agency_id = ?", +a) : await pocsOf(c.var.db, "1 = 1"));
  })
  .post("/", async c => {
    const v = await body(c, PocIn.extend({ brand_id: opt(z.number().int()), agency_id: opt(z.number().int()) })), db = c.var.db;
    if (!v.brand_id === !v.agency_id) throw new AppError("A POC belongs to one brand or one agency");
    if (v.brand_id && !(await db.first("SELECT 1 FROM brands WHERE id = ?", v.brand_id))) throw notFound("Brand");
    if (v.agency_id) await getAgency(db, v.agency_id);
    const id = await db.insert("pocs", { ...v, brand_id: v.brand_id ?? null, agency_id: v.agency_id ?? null, created_at: now(), updated_at: now() });
    return c.json(await db.first<PocRow>("SELECT * FROM pocs WHERE id = ?", id), 201);
  })
  .patch("/:id", async c => {
    const id = idParam(c), v = await body(c, PocIn.partial()), db = c.var.db;
    if (!(await db.first("SELECT 1 FROM pocs WHERE id = ?", id))) throw notFound("POC");
    await db.update("pocs", id, { ...v, updated_at: now() }); return c.json(await db.first<PocRow>("SELECT * FROM pocs WHERE id = ?", id));
  })
  .delete("/:id", async c => { await c.var.db.run("DELETE FROM pocs WHERE id = ?", idParam(c)); return c.json({ ok: true }); });
