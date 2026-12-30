// Leads: who messaged us about work (Instagram DMs). The daily inbox job posts what it found to POST /leads/ingest;
// Today shows the open ones ("reply first"). Marking one followed up hides it until they message again.
import { z } from "zod";
import { router } from "../app.ts";
import { Db, now } from "../lib/db.ts";
import { AppError, body, idParam, notFound, opt, zMoney, zText } from "../lib/http.ts";
import { logEvent } from "../lib/core.ts";
import { brandIdFor } from "./brands.ts";
import { createDeal, DEAL_TYPES } from "./deals.ts";

export interface LeadRow {
  id: number; platform: string; thread_key: string; handle: string | null; name: string; folder: string | null; kind: string; priority: number; summary: string | null;
  last_their_at: string | null; last_their_text: string | null; last_our_at: string | null; followed_up_at: string | null; status: "open" | "followed_up" | "dismissed";
  brand_id: number | null; agency_id: number | null; deal_id: number | null; created_at: string; updated_at: string;
}
export const KINDS = ["paid", "barter", "collab", "ugc", "pr", "shoutout", "campaign", "rate_ask", "other"] as const;
const handleOf = (v?: string | null) => { const h = String(v || "").trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").split(/[/?#\s]/)[0]; return h ? "@" + h : null; };
const later = (a?: string | null, b?: string | null) => !!a && (!b || a > b);

export async function readLeads(db: Db, where = "1 = 1", ...args: unknown[]) {
  return db.all<LeadRow & { brand: string | null; agency: string | null }>(`SELECT l.*, b.name AS brand, a.name AS agency FROM leads l
    LEFT JOIN brands b ON b.id = l.brand_id LEFT JOIN agencies a ON a.id = l.agency_id WHERE ${where}
    ORDER BY l.priority DESC, COALESCE(l.last_their_at, l.created_at) DESC`, ...args);
}

const Poc = z.object({ name: zText(80).min(1), role: opt(zText(80)), phone: opt(zText(40)), email: opt(zText(120)), instagram: opt(zText(200)) });
const Item = z.object({
  thread_key: zText(120).min(1), name: zText(120).min(1), handle: opt(zText(200)), folder: opt(z.enum(["primary", "general", "requests", "hidden"])),
  kind: z.enum(KINDS).default("other"), priority: z.number().int().min(1).max(5).default(2), summary: opt(zText(600)),
  their_at: opt(z.string().datetime()), their_text: opt(zText(1000)), our_at: opt(z.string().datetime()),
  // as many details as can be found (profile bio, website contact page): website, general email / phone go on a "Team" POC
  agency: z.object({ name: zText(80).min(1), instagram: opt(zText(200)), website: opt(zText(500)), email: opt(zText(120)), phone: opt(zText(40)), poc: Poc.optional() }).optional(),
  brand: z.object({ name: zText(80).min(1), instagram: opt(zText(200)), website: opt(zText(500)), email: opt(zText(120)), phone: opt(zText(40)), poc: Poc.optional() }).optional(),
  brief: z.object({ type: z.enum(DEAL_TYPES).default("collab"), fee: opt(zMoney), deliverables: z.array(z.object({ kind: z.enum(["reel", "post", "story", "other"]), qty: z.number().int().min(1).max(30).default(1), label: opt(zText(120)) })).max(10).optional() }).optional(),
});

async function agencyFor(db: Db, a: NonNullable<z.infer<typeof Item>["agency"]>) {
  const ig = handleOf(a.instagram);
  const hit = await db.first<{ id: number }>("SELECT id FROM agencies WHERE name = ? OR (? IS NOT NULL AND lower(instagram) = lower(?))", a.name.trim(), ig, ig);
  if (hit) return { id: hit.id, created: false };
  const id = await db.insert("agencies", { name: a.name.trim(), instagram: ig, notes: "Added by the daily inbox job", created_at: now(), updated_at: now() });
  await logEvent(db, { on: { type: "agency", id }, text: "➕ Added from an Instagram DM" }); return { id, created: true };
}
async function pocFor(db: Db, owner: { brand_id?: number; agency_id?: number }, p: z.infer<typeof Poc>) {
  const col = owner.agency_id ? "agency_id" : "brand_id", oid = owner.agency_id ?? owner.brand_id;
  const hit = await db.first<{ id: number }>(`SELECT id FROM pocs WHERE ${col} = ? AND lower(name) = lower(?)`, oid, p.name);
  if (hit) return hit.id;
  return db.insert("pocs", { brand_id: owner.brand_id ?? null, agency_id: owner.agency_id ?? null, name: p.name, role: p.role ?? null, phone: p.phone ?? null, email: p.email ?? null,
    instagram: handleOf(p.instagram), notes: "Added by the daily inbox job", created_at: now(), updated_at: now() });
}

/** one DM thread the job looked at → lead updated; agency / brand / POC / deal created when new; history lines written */
export async function ingest(db: Db, v: z.infer<typeof Item>) {
  const old = await db.first<LeadRow>("SELECT * FROM leads WHERE thread_key = ?", v.thread_key);
  const fresh = later(v.their_at, old?.last_their_at) || (!old && !v.their_at);
  const made: Record<string, unknown> = {};
  let agency_id = old?.agency_id ?? null, brand_id = old?.brand_id ?? null, deal_id = old?.deal_id ?? null;
  const team = async (owner: { brand_id?: number; agency_id?: number }, x: { email?: string | null; phone?: string | null }) => { if (x.email || x.phone) await pocFor(db, owner, { name: "Team", role: "General contact", email: x.email ?? null, phone: x.phone ?? null }); };
  if (v.agency) { const a = await agencyFor(db, v.agency); agency_id = a.id; if (a.created) made.agency = v.agency.name; if (v.agency.poc) await pocFor(db, { agency_id }, v.agency.poc);
    if (v.agency.website) await db.run("UPDATE agencies SET website = ? WHERE id = ? AND (website IS NULL OR website = '')", v.agency.website, agency_id); await team({ agency_id }, v.agency); }
  if (v.brand) {
    const before = await db.first<{ id: number }>("SELECT id FROM brands WHERE lower(name) = lower(?)", v.brand.name.trim());
    brand_id = await brandIdFor(db, v.brand.name); if (!before) made.brand = v.brand.name;
    const ig = handleOf(v.brand.instagram); if (ig) await db.run("UPDATE brands SET instagram = ? WHERE id = ? AND (instagram IS NULL OR instagram = '')", ig, brand_id);
    if (v.brand.website) await db.run("UPDATE brands SET website = ? WHERE id = ? AND (website IS NULL OR website = '')", v.brand.website, brand_id);
    await team({ brand_id }, v.brand);
    if (v.brand.poc && !v.agency) await pocFor(db, { brand_id }, v.brand.poc);
  }
  // a real brief with a named brand becomes a New deal (once per lead)
  if (v.brief && brand_id && !deal_id) {
    deal_id = await createDeal(db, { brand: (await db.first<{ name: string }>("SELECT name FROM brands WHERE id = ?", brand_id))!.name, type: v.brief.type, fee: v.brief.fee ?? null,
      agency_id, source: agency_id ? "agency" : "inbound", instagram: handleOf(v.handle), message: [v.summary, v.their_text].filter(Boolean).join("\n\n").slice(0, 4000) || null,
      deliverables: v.brief.deliverables?.length ? v.brief.deliverables : undefined } as any, `From an Instagram DM${v.agency ? ` via ${v.agency.name}` : ""}`);
    made.deal = deal_id;
  }
  const row: Record<string, unknown> = { name: v.name, handle: handleOf(v.handle) ?? old?.handle ?? null, folder: v.folder ?? old?.folder ?? null, kind: v.kind, priority: v.priority,
    summary: v.summary ?? old?.summary ?? null, brand_id, agency_id, deal_id, updated_at: now() };
  if (later(v.their_at, old?.last_their_at)) Object.assign(row, { last_their_at: v.their_at, last_their_text: v.their_text ?? null });
  if (later(v.our_at, old?.last_our_at)) row.last_our_at = v.our_at;
  const theirs = (row.last_their_at as string) ?? old?.last_their_at ?? null, ours = (row.last_our_at as string) ?? old?.last_our_at ?? null;
  // open when they wrote after our last reply and after "followed up"; a dismissed lead stays dismissed
  const handled = [ours, old?.followed_up_at].filter(Boolean).sort().pop() ?? null;   // our last reply or "followed up", whichever is later
  const status = old?.status === "dismissed" ? "dismissed" : !theirs ? (old?.status ?? "open") : later(theirs, handled) ? "open" : "followed_up";
  row.status = status;
  let id: number;
  if (old) { await db.update("leads", old.id, row); id = old.id; }
  else id = await db.insert("leads", { platform: "instagram", thread_key: v.thread_key, ...row, last_their_at: row.last_their_at ?? null, last_their_text: row.last_their_text ?? null, created_at: now() });
  if (fresh) {   // the conversation shows up in their history
    const text = `📩 Instagram DM${v.folder && v.folder !== "primary" ? ` (${v.folder})` : ""} from ${v.name}${handleOf(v.handle) ? " " + handleOf(v.handle) : ""}: ${v.summary || v.their_text || "new message"}`;
    const at = v.their_at ?? now();
    if (agency_id) await logEvent(db, { on: { type: "agency", id: agency_id }, at, text });
    if (brand_id) await logEvent(db, { on: { type: "brand", id: brand_id }, at, text });
    if (deal_id && !made.deal) await logEvent(db, { on: { type: "deal", id: deal_id }, at, text });
  }
  return { lead_id: id, status, new_message: fresh, ...made };
}

export const leads = router()
  .get("/", async c => { const s = c.req.query("status"); return c.json(s ? await readLeads(c.var.db, "l.status = ?", s) : await readLeads(c.var.db)); })
  .post("/ingest", async c => {   // {items: [...]} from the daily inbox job
    const { items } = await body(c, z.object({ items: z.array(Item).max(200) })), db = c.var.db, out = [];
    for (const it of items) out.push({ thread_key: it.thread_key, name: it.name, ...(await ingest(db, it)) });
    return c.json({ results: out, open: (await readLeads(db, "l.status = 'open'")).length });
  })
  .patch("/:id", async c => {
    const id = idParam(c), v = await body(c, z.object({ kind: z.enum(KINDS).optional(), priority: z.number().int().min(1).max(5).optional(), summary: opt(zText(600)),
      brand_id: opt(z.number().int()), agency_id: opt(z.number().int()), deal_id: opt(z.number().int()) })), db = c.var.db;
    if (!(await db.first("SELECT 1 FROM leads WHERE id = ?", id))) throw notFound("Lead");
    await db.update("leads", id, { ...v, updated_at: now() }); return c.json((await readLeads(db, "l.id = ?", id))[0]);
  })
  .post("/:id/followed-up", async c => {   // hide until they message again
    const id = idParam(c), db = c.var.db, l = await db.first<LeadRow>("SELECT * FROM leads WHERE id = ?", id); if (!l) throw notFound("Lead");
    await db.update("leads", id, { status: "followed_up", followed_up_at: now(), updated_at: now() });
    const text = `✅ Followed up with ${l.name}${l.handle ? " " + l.handle : ""}`;
    if (l.agency_id) await logEvent(db, { on: { type: "agency", id: l.agency_id }, text });
    if (l.deal_id) await logEvent(db, { on: { type: "deal", id: l.deal_id }, text }); else if (l.brand_id) await logEvent(db, { on: { type: "brand", id: l.brand_id }, text });
    return c.json((await readLeads(db, "l.id = ?", id))[0]);
  })
  .post("/:id/dismiss", async c => { const id = idParam(c), db = c.var.db; await db.update("leads", id, { status: "dismissed", updated_at: now() }); return c.json({ ok: true }); })
  .post("/:id/reopen", async c => { const id = idParam(c), db = c.var.db; await db.update("leads", id, { status: "open", updated_at: now() }); return c.json({ ok: true }); })
  .delete("/:id", async c => { await c.var.db.run("DELETE FROM leads WHERE id = ?", idParam(c)); return c.json({ ok: true }); });
