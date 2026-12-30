// Leads: who messaged us about work (Instagram DMs). The daily inbox job posts what it found to POST /leads/ingest;
// Today shows the open ones ("reply first"). Marking one followed up hides it until they message again.
import { z } from "zod";
import { router } from "../app.ts";
import { Db, json, now } from "../lib/db.ts";
import { AppError, body, idParam, notFound, opt, zMoney, zText } from "../lib/http.ts";
import { logEvent, historyOf, type Entity } from "../lib/core.ts";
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
  return (await db.all<LeadRow & { brand: string | null; agency: string | null; proposal: string | null }>(`SELECT l.*, b.name AS brand, a.name AS agency FROM leads l
    LEFT JOIN brands b ON b.id = l.brand_id LEFT JOIN agencies a ON a.id = l.agency_id WHERE ${where}
    ORDER BY l.priority DESC, COALESCE(l.last_their_at, l.created_at) DESC`, ...args)).map(l => ({ ...l, proposal: json(l.proposal, null) }));
}

const Poc = z.object({ name: zText(80).min(1), role: opt(zText(80)), phone: opt(zText(40)), email: opt(zText(120)), instagram: opt(zText(200)) });
const Item = z.object({
  thread_key: zText(120).min(1), name: zText(120).min(1), handle: opt(zText(200)), folder: opt(z.enum(["primary", "general", "requests", "hidden"])),
  kind: z.enum(KINDS).default("other"), priority: z.number().int().min(1).max(5).default(2), summary: opt(zText(600)),
  their_at: opt(z.string().datetime()), their_text: opt(zText(1000)), our_at: opt(z.string().datetime()), our_text: opt(zText(1000)),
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

const Proposal = z.object({ agency: Item.shape.agency.nullable(), brand: Item.shape.brand.nullable(), brief: Item.shape.brief.nullable() }).partial();
type ProposalT = z.infer<typeof Proposal>;
const dmText = (l: { name: string; handle: string | null; folder: string | null; summary: string | null; last_their_text: string | null }) =>
  `📩 Instagram DM${l.folder && l.folder !== "primary" ? ` (${l.folder})` : ""} from ${l.name}${l.handle ? " " + l.handle : ""}: ${l.summary || l.last_their_text || "new message"}`;

/** one DM thread the job / Claude looked at → the lead is saved with what it proposes to create. Nothing else is created until you approve it. */
export async function ingest(db: Db, v: z.infer<typeof Item>) {
  const old = await db.first<LeadRow & { proposal: string | null; approved_at: string | null }>("SELECT * FROM leads WHERE thread_key = ?", v.thread_key);
  const fresh = later(v.their_at, old?.last_their_at) || (!old && !v.their_at);
  const prev: ProposalT = old?.proposal ? JSON.parse(old.proposal) : {};
  const proposal: ProposalT = { agency: v.agency ?? prev.agency ?? null, brand: v.brand ?? prev.brand ?? null, brief: v.brief ?? prev.brief ?? null };
  const row: Record<string, unknown> = { name: v.name, handle: handleOf(v.handle) ?? old?.handle ?? null, folder: v.folder ?? old?.folder ?? null, kind: v.kind, priority: v.priority,
    summary: v.summary ?? old?.summary ?? null, proposal: JSON.stringify(proposal), updated_at: now() };
  if (later(v.their_at, old?.last_their_at)) Object.assign(row, { last_their_at: v.their_at, last_their_text: v.their_text ?? null });
  if (later(v.our_at, old?.last_our_at)) row.last_our_at = v.our_at;
  const theirs = (row.last_their_at as string) ?? old?.last_their_at ?? null, ours = (row.last_our_at as string) ?? old?.last_our_at ?? null;
  // open when they wrote after our last reply and after "followed up"; a dismissed lead stays dismissed
  const handled = [ours, old?.followed_up_at].filter(Boolean).sort().pop() ?? null;
  const status = old?.status === "dismissed" ? "dismissed" : !theirs ? (old?.status ?? "open") : later(theirs, handled) ? "open" : "followed_up";
  row.status = status;
  let id: number;
  if (old) { await db.update("leads", old.id, row); id = old.id; }
  else id = await db.insert("leads", { platform: "instagram", thread_key: v.thread_key, ...row, last_their_at: row.last_their_at ?? null, last_their_text: row.last_their_text ?? null, created_at: now() });
  // every new message — theirs or our reply — is logged on the lead, and (once approved) on what it's linked to
  const linked = (old?.approved_at ? [["agency", old.agency_id], ["brand", old.brand_id], ["deal", old.deal_id]] : []).filter(([, x]) => x) as [Entity, number][];
  const log = async (at: string, text: string) => { await logEvent(db, { on: { type: "lead", id }, at, text }); for (const [t, x] of linked) await logEvent(db, { on: { type: t, id: x }, at, text }); };
  if (later(v.their_at, old?.last_their_at) || (!old && v.their_at)) await log(v.their_at!, dmText({ ...(old ?? {}), ...(row as any) } as any) + (v.their_text && v.summary ? ` — “${v.their_text.slice(0, 200)}”` : ""));
  if (later(v.our_at, old?.last_our_at)) await log(v.our_at!, `💬 We replied on Instagram to ${v.name}${v.our_text ? `: “${v.our_text.slice(0, 200)}”` : ""}`);
  const linkedNow = !old?.approved_at ? await autoLink(db, id) : null;
  return { lead_id: id, status, new_message: fresh, needs_approval: !old?.approved_at && !linkedNow, linked: !!linkedNow };
}

/** a lead whose brand / agency is already in the dashboard (and needs no new deal) is linked straight away — nothing to approve */
async function autoLink(db: Db, id: number) {
  const l = await db.first<LeadRow & { proposal: string | null; approved_at: string | null }>("SELECT * FROM leads WHERE id = ?", id);
  if (!l || l.approved_at) return null;
  const p: ProposalT = l.proposal ? JSON.parse(l.proposal) : {};
  if (!p.agency && !p.brand) return null;   // nothing to match on
  const ag = p.agency ? await db.first<{ id: number }>("SELECT id FROM agencies WHERE name = ? OR (? IS NOT NULL AND lower(instagram) = lower(?))", p.agency.name.trim(), handleOf(p.agency.instagram), handleOf(p.agency.instagram)) : null;
  const br = p.brand ? await db.first<{ id: number }>("SELECT id FROM brands WHERE lower(name) = lower(?)", p.brand.name.trim()) : null;
  if ((p.agency && !ag) || (p.brand && !br)) return null;   // something new would be made → you approve
  // the deal it's about: their open deal (newest), else their latest deal
  const deal = br ? await db.first<{ id: number }>("SELECT id FROM deals WHERE brand_id = ? ORDER BY (status IN ('new','confirmed','hold')) DESC, updated_at DESC LIMIT 1", br.id)
    : ag ? await db.first<{ id: number }>("SELECT id FROM deals WHERE agency_id = ? ORDER BY (status IN ('new','confirmed','hold')) DESC, updated_at DESC LIMIT 1", ag.id) : null;
  if (p.brief && !deal) return null;   // a real brief and no deal yet → you approve the new deal
  await db.update("leads", id, { agency_id: ag?.id ?? null, brand_id: br?.id ?? null, deal_id: deal?.id ?? null, approved_at: now(), updated_at: now() });
  return { agency_id: ag?.id ?? null, brand_id: br?.id ?? null, deal_id: deal?.id ?? null };
}

/** you approved a lead: make what it proposes (agency, brand, POCs, company details, a New deal for a real brief) and write the history */
export async function approve(db: Db, id: number) {
  const l = await db.first<LeadRow & { proposal: string | null; approved_at: string | null; created_by: string | null }>("SELECT * FROM leads WHERE id = ?", id);
  if (!l) throw notFound("Lead"); if (l.approved_at) throw new AppError("Already approved", 409);
  const p: ProposalT = l.proposal ? JSON.parse(l.proposal) : {}, made: Record<string, unknown> = {};
  let agency_id = l.agency_id, brand_id = l.brand_id, deal_id = l.deal_id;
  const fill = async (table: "brands" | "agencies", rid: number, x: { website?: string | null; email?: string | null; phone?: string | null }) => {   // never overwrites
    for (const k of ["website", "email", "phone"] as const) if (x[k]) await db.run(`UPDATE ${table} SET ${k} = ? WHERE id = ? AND (${k} IS NULL OR ${k} = '')`, x[k], rid); };
  if (p.agency) { const a = await agencyFor(db, p.agency); agency_id = a.id; if (a.created) made.agency = p.agency.name; if (p.agency.poc) await pocFor(db, { agency_id }, p.agency.poc); await fill("agencies", agency_id, p.agency); }
  if (p.brand) {
    const before = await db.first<{ id: number }>("SELECT id FROM brands WHERE lower(name) = lower(?)", p.brand.name.trim());
    brand_id = await brandIdFor(db, p.brand.name); if (!before) made.brand = p.brand.name;
    const ig = handleOf(p.brand.instagram); if (ig) await db.run("UPDATE brands SET instagram = ? WHERE id = ? AND (instagram IS NULL OR instagram = '')", ig, brand_id);
    await fill("brands", brand_id, p.brand); if (p.brand.poc && !p.agency) await pocFor(db, { brand_id }, p.brand.poc);
  }
  if (p.brief && brand_id && !deal_id) {
    deal_id = await createDeal(db, { brand: (await db.first<{ name: string }>("SELECT name FROM brands WHERE id = ?", brand_id))!.name, type: p.brief.type, fee: p.brief.fee ?? null,
      agency_id, source: agency_id ? "agency" : "inbound", instagram: l.handle, message: [l.summary, l.last_their_text].filter(Boolean).join("\n\n").slice(0, 4000) || null,
      deliverables: p.brief.deliverables?.length ? p.brief.deliverables : undefined } as any, `From an Instagram DM${p.agency ? ` via ${p.agency.name}` : ""}`);
    made.deal = deal_id;
  }
  await db.update("leads", id, { agency_id, brand_id, deal_id, approved_at: now(), updated_at: now() });
  const at = l.last_their_at ?? now(), text = dmText(l);
  if (agency_id) await logEvent(db, { on: { type: "agency", id: agency_id }, at, text });
  if (brand_id) await logEvent(db, { on: { type: "brand", id: brand_id }, at, text });
  if (deal_id && !made.deal) await logEvent(db, { on: { type: "deal", id: deal_id }, at, text });
  return made;
}

export const leads = router()
  .get("/", async c => { const s = c.req.query("status"); return c.json(s ? await readLeads(c.var.db, "l.status = ?", s) : await readLeads(c.var.db)); })
  .post("/ingest", async c => {   // {items: [...]} from the daily inbox job
    const { items } = await body(c, z.object({ items: z.array(Item).max(200) })), db = c.var.db, out = [];
    for (const it of items) out.push({ thread_key: it.thread_key, name: it.name, ...(await ingest(db, it)) });
    return c.json({ results: out, open: (await readLeads(db, "l.status = 'open'")).length });
  })
  .patch("/:id", async c => {
    const id = idParam(c), v = await body(c, z.object({ thread_key: z.string().regex(/^\d{6,30}$/, "an Instagram chat id (digits)").optional(), kind: z.enum(KINDS).optional(), priority: z.number().int().min(1).max(5).optional(), summary: opt(zText(600)),
      brand_id: opt(z.number().int()), agency_id: opt(z.number().int()), deal_id: opt(z.number().int()) })), db = c.var.db;
    if (!(await db.first("SELECT 1 FROM leads WHERE id = ?", id))) throw notFound("Lead");
    await db.update("leads", id, { ...v, updated_at: now() }); return c.json((await readLeads(db, "l.id = ?", id))[0]);
  })
  .get("/:id/history", async c => c.json(await historyOf(c.var.db, { type: "lead", id: idParam(c) })))
  .post("/relink", async c => {   // link every waiting lead whose brand / agency already exists
    const db = c.var.db, ids = await db.all<{ id: number }>("SELECT id FROM leads WHERE approved_at IS NULL"); let n = 0;
    for (const { id } of ids) if (await autoLink(db, id)) n++;
    return c.json({ linked: n, still_to_approve: ids.length - n });
  })
  .post("/:id/approve", async c => {   // only you: makes the agency / brand / POCs / deal the lead proposes
    if (c.var.db.actor !== "you") throw new AppError("Only Shubhi approves leads", 403);
    const id = idParam(c), lead = await c.var.db.first<{ created_by: string | null }>("SELECT created_by FROM leads WHERE id = ?", id);
    // the records are tagged with whoever proposed them (the inbox job or Claude), so "Who added what" stays honest
    const by = lead?.created_by === "job" || lead?.created_by === "claude" ? lead.created_by : "you";
    const made = await approve(new Db(c.env.DB, by), id); return c.json({ made, lead: (await readLeads(c.var.db, "l.id = ?", id))[0] });
  })
  .patch("/:id/proposal", async c => {   // change what Approve will create (e.g. the brand's name, the fee) — null removes a part
    const id = idParam(c), v = await body(c, Proposal), db = c.var.db;
    const l = await db.first<{ proposal: string | null; approved_at: string | null }>("SELECT proposal, approved_at FROM leads WHERE id = ?", id); if (!l) throw notFound("Lead");
    if (l.approved_at) throw new AppError("Already approved — change the brand / agency / deal itself", 409);
    await db.update("leads", id, { proposal: JSON.stringify({ ...(l.proposal ? JSON.parse(l.proposal) : {}), ...v }), updated_at: now() });
    return c.json((await readLeads(db, "l.id = ?", id))[0]);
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
