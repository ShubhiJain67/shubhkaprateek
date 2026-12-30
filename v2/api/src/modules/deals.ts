// Deals: one agreement with a brand. You move it new → confirmed → closed (or hold / declined); its production stage is derived.
import { z } from "zod";
import { router } from "../app.ts";
import { Db, json, now, today } from "../lib/db.ts";
import { AppError, body, idParam, notFound, opt, zDay, zMoment, zMoney, zText } from "../lib/http.ts";
import { bustPublic, logEvent } from "../lib/core.ts";
import { brandIdFor } from "./brands.ts";
import { checkDealMove, deriveStage, DEAL_STATUSES, type DealStatus, type DerivedStage } from "../domain/deal-stage.ts";
import type { ConceptStatus, ContentKind } from "../domain/concept-flow.ts";

export const DEAL_TYPES = ["collab", "ugc", "pr", "campaign", "shoutout"] as const;
const KIND_WORD: Record<string, string> = { reel: "Reel", post: "Post", story: "Story" };

export interface DealRow {
  id: number; brand_id: number; status: DealStatus; hold_from: DealStatus | null; type: (typeof DEAL_TYPES)[number]; source: string | null; package: string | null;
  fee: number | null; affiliate_pct: number | null; requires_approval: number; needs_product: number;
  product_dispatched_at: string | null; product_received_at: string | null; return_product: number; returned_at: string | null; collab_added_at: string | null;
  shoot_by: string | null; post_by: string | null; payment_due: string | null; brief_script: string | null; brief_rules: string | null;
  email: string | null; instagram: string | null; message: string | null; notes: string | null; show_in_kit: number; kit_views: string | null;
  pitched_reel_id: number | null; pitch_stats: string | null; agency_id: number | null; paid_by: "brand" | "agency"; agency_cut: number | null;
  handover_via: "drive" | "whatsapp" | "email" | "instagram" | "not_required" | null; handover_url: string | null; handover_at: string | null; created_at: string; updated_at: string;
}

/** everything needed to work out a deal's stage, for one deal or many (one query each) */
export async function stagesFor(db: Db, deals: DealRow[]): Promise<Map<number, DerivedStage>> {
  if (!deals.length) return new Map();
  const ids = deals.map(d => d.id), ph = ids.map(() => "?").join(",");
  const [dl, cs, fees] = await Promise.all([
    db.all<{ deal_id: number; kind: string; qty: number }>(`SELECT deal_id, kind, qty FROM deal_deliverables WHERE deal_id IN (${ph})`, ...ids),
    db.all<{ deal_id: number; kind: ContentKind; status: ConceptStatus }>(`SELECT deal_id, kind, status FROM concepts WHERE deal_id IN (${ph}) AND status <> 'dropped'`, ...ids),
    // pending if anything is still due, else received
    db.all<{ deal_id: number; status: "pending" | "received" | "cancelled" }>(`SELECT deal_id, CASE MIN(CASE status WHEN 'pending' THEN 0 WHEN 'received' THEN 1 ELSE 2 END) WHEN 0 THEN 'pending' WHEN 1 THEN 'received' ELSE 'cancelled' END AS status
      FROM earnings WHERE source = 'fee' AND deal_id IN (${ph}) GROUP BY deal_id`, ...ids),
  ]);
  const t = today();
  return new Map(deals.map(d => [d.id, deriveStage({ status: d.status, needs_product: d.needs_product, product_received_at: d.product_received_at, post_by: d.post_by,
    deliverables: dl.filter(x => x.deal_id === d.id), concepts: cs.filter(x => x.deal_id === d.id), fee: fees.find(f => f.deal_id === d.id) ?? null }, t)]));
}
export async function getDeal(db: Db, id: number) { const d = await db.first<DealRow>("SELECT * FROM deals WHERE id = ?", id); if (!d) throw notFound("Deal"); return d; }

/** a confirmed deal gets one concept per owed reel / post / story (never removes any) */
export async function syncOwedConcepts(db: Db, dealId: number) {
  const d = await getDeal(db, dealId); if (d.status !== "confirmed" && d.status !== "hold") return 0;
  const brand = (await db.first<{ name: string }>("SELECT name FROM brands WHERE id = ?", d.brand_id))!.name;
  const owed = await db.all<{ kind: ContentKind; qty: number }>("SELECT kind, SUM(qty) AS qty FROM deal_deliverables WHERE deal_id = ? AND kind <> 'other' GROUP BY kind", dealId);
  const have = await db.all<{ kind: ContentKind; n: number; pos: number }>("SELECT kind, COUNT(*) AS n, MAX(position) AS pos FROM concepts WHERE deal_id = ? AND status <> 'dropped' GROUP BY kind", dealId);
  const items = await db.all<{ product_id: number }>("SELECT product_id FROM deal_items WHERE deal_id = ? AND product_id IS NOT NULL", dealId);
  let pos = Math.max(-1, ...have.map(h => h.pos)), made = 0;
  for (const o of owed) {
    const n = have.find(h => h.kind === o.kind)?.n ?? 0;
    for (let k = n; k < Math.min(o.qty, 30); k++) {
      const cid = await db.insert("concepts", { deal_id: dealId, kind: o.kind, title: `${brand} · ${KIND_WORD[o.kind]} ${k + 1}`, status: "planned",
        post_on: k === 0 && o.kind === "reel" ? d.post_by : null, position: ++pos, created_at: now(), updated_at: now() });
      if (o.kind === "reel") for (const it of items) await db.run("INSERT OR IGNORE INTO concept_products (concept_id, product_id) VALUES (?, ?)", cid, it.product_id);
      made++;
    }
  }
  return made;
}

/** the deal's fee as Earnings: what's been received (one line per payment) + one pending line for what's still due */
async function syncFee(db: Db, d: DealRow) {
  const rows = await db.all<{ id: number; status: string; amount: number }>("SELECT id, status, amount FROM earnings WHERE source = 'fee' AND deal_id = ?", d.id);
  const want = (d.status === "confirmed" || d.status === "closed" || (d.status === "hold" && d.hold_from === "confirmed")) && (d.fee ?? 0) > 0;
  const received = rows.filter(r => r.status === "received").reduce((t, r) => t + r.amount, 0);
  const due = want ? (d.fee ?? 0) - received : 0, pend = rows.find(r => r.status === "pending");
  const payer = d.paid_by === "agency" ? d.agency_id : null;   // who the money comes from
  await db.run("UPDATE earnings SET agency_id = ? WHERE source = 'fee' AND deal_id = ? AND agency_id IS NOT ?", payer, d.id, payer);
  if (due > 0) {
    if (pend) await db.run("UPDATE earnings SET amount = ?, due_on = ?, brand_id = ?, updated_at = ? WHERE id = ?", due, d.payment_due, d.brand_id, now(), pend.id);
    else await db.insert("earnings", { source: "fee", deal_id: d.id, brand_id: d.brand_id, agency_id: payer, amount: due, label: received ? "Fee · balance" : "Fee", earned_on: today(), due_on: d.payment_due, status: "pending", created_at: now(), updated_at: now() });
  } else if (pend) await db.run("UPDATE earnings SET status = 'cancelled', updated_at = ? WHERE id = ?", now(), pend.id);
}

const Deliverable = z.object({ kind: z.enum(["reel", "post", "story", "other"]), qty: z.number().int().min(1).max(30).default(1), label: opt(zText(120)), done: z.boolean().optional(), rate: opt(zMoney) });   // rate = ₹ per unit
const Item = z.object({ product_id: opt(z.number().int()), name: opt(zText(200)), url: opt(zText(1000)), worth: opt(zMoney), affiliate_url: opt(zText(1000)) });
const Contact = z.object({ name: opt(zText(80)), role: opt(zText(80)), phone: opt(zText(40)), email: opt(zText(120)), instagram: opt(zText(200)) });   // a new brand POC (media kit form)
const DealFields = z.object({
  brand: zText(80).min(1), type: z.enum(DEAL_TYPES).optional(), source: opt(zText(40)), package: opt(zText(120)), fee: opt(zMoney), affiliate_pct: opt(z.number().min(0).max(100)),
  requires_approval: z.boolean().optional(), needs_product: z.boolean().optional(), return_product: z.boolean().optional(),
  product_dispatched_at: opt(zMoment), product_received_at: opt(zMoment), returned_at: opt(zMoment), collab_added_at: opt(zMoment),
  shoot_by: opt(zDay), post_by: opt(zDay), payment_due: opt(zDay), brief_script: opt(zText(20000)), brief_rules: opt(zText(5000)),
  email: opt(zText(120)), instagram: opt(zText(200)), message: opt(zText(4000)), notes: opt(zText(4000)), show_in_kit: z.boolean().optional(), kit_views: opt(zText(20)),
  agency_id: opt(z.number().int()), paid_by: z.enum(["brand", "agency"]).optional(), agency_cut: opt(zMoney),
  handover_via: opt(z.enum(["drive", "whatsapp", "email", "instagram", "not_required"])), handover_url: opt(z.string().trim().url().max(1000)), handover_at: opt(zDay),   // content files for the brand
  deliverables: z.array(Deliverable).max(30).optional(), items: z.array(Item).max(30).optional(),
  poc_ids: z.array(z.number().int()).max(20).optional(),   // the people on this deal: its brand's POCs and its agency's
  contacts: z.array(Contact).max(10).optional(),            // new people → added as the brand's POCs and put on the deal
});
const LISTS = ["deliverables", "items", "contacts", "poc_ids"] as const;

async function saveLists(db: Db, id: number, v: Partial<z.infer<typeof DealFields>>) {
  const st = [];
  if (v.deliverables) st.push(db.stmt("DELETE FROM deal_deliverables WHERE deal_id = ?", id), ...v.deliverables.map(x => db.stmt("INSERT INTO deal_deliverables (deal_id, kind, qty, label, done, rate) VALUES (?, ?, ?, ?, ?, ?)", id, x.kind, x.qty, x.label ?? null, x.done ? 1 : 0, x.rate ?? null)));
  await db.batch(st);
  const d = await getDeal(db, id);
  if (v.poc_ids) {   // only people from this deal's brand or agency
    const ok = v.poc_ids.length ? await db.all<{ id: number }>(`SELECT id FROM pocs WHERE id IN (${v.poc_ids.map(() => "?").join(",")}) AND (brand_id = ? OR agency_id = ?)`, ...v.poc_ids, d.brand_id, d.agency_id) : [];
    if (ok.length !== new Set(v.poc_ids).size) throw new AppError("A POC on this deal must be from its brand or its agency");
    await db.batch([db.stmt("DELETE FROM deal_pocs WHERE deal_id = ?", id), ...ok.map(p => db.stmt("INSERT INTO deal_pocs (deal_id, poc_id) VALUES (?, ?)", id, p.id))]);
  }
  for (const x of v.contacts ?? []) {
    const name = x.name || x.instagram || x.phone || x.email; if (!name) continue;
    const pid = (await db.first<{ id: number }>("SELECT id FROM pocs WHERE brand_id = ? AND lower(name) = lower(?) AND COALESCE(phone, '') = COALESCE(?, '')", d.brand_id, name, x.phone ?? null))?.id
      ?? await db.insert("pocs", { brand_id: d.brand_id, name, role: x.role ?? null, phone: x.phone ?? null, email: x.email ?? null,
        instagram: x.instagram ? "@" + x.instagram.replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").split(/[/?#]/)[0] : null, created_at: now(), updated_at: now() });
    await db.run("INSERT OR IGNORE INTO deal_pocs (deal_id, poc_id) VALUES (?, ?)", id, pid);
  }
  if (v.items) {   // items keep their ids where possible (their product-worth earnings point at them)
    const old = await db.all<{ id: number }>("SELECT id FROM deal_items WHERE deal_id = ? ORDER BY id", id);
    for (let i = 0; i < v.items.length; i++) { const x = v.items[i], row = { product_id: x.product_id ?? null, name: x.name ?? null, url: x.url ?? null, worth: x.worth ?? null, affiliate_url: x.affiliate_url ?? null };
      if (old[i]) await db.update("deal_items", old[i].id, row); else await db.insert("deal_items", { deal_id: id, ...row }); }
    for (const o of old.slice(v.items.length)) await db.run("DELETE FROM deal_items WHERE id = ?", o.id);
    await db.run("UPDATE earnings SET amount = (SELECT worth FROM deal_items i WHERE i.id = earnings.deal_item_id), updated_at = ? WHERE source = 'product' AND deal_id = ? AND deal_item_id IS NOT NULL AND status <> 'cancelled' AND (SELECT worth FROM deal_items i WHERE i.id = earnings.deal_item_id) > 0", now(), id);
  }
}
function scalarCols(v: Record<string, unknown>) { const out: Record<string, unknown> = {}; for (const [k, x] of Object.entries(v)) if (!(LISTS as readonly string[]).includes(k) && k !== "brand") out[k] = x; return out; }

/** a package's deliverables, as the starting list for a new deal */
async function packageDeliverables(db: Db, name?: string | null) {
  if (!name) return null; const p = await db.first<{ deliverables: string }>("SELECT deliverables FROM packages WHERE name = ?", name);
  const d = json<z.infer<typeof Deliverable>[]>(p?.deliverables, []); return d.length ? d : null;
}

async function checkAgency(db: Db, v: { agency_id?: number | null; paid_by?: string }) {
  if (v.agency_id && !(await db.first("SELECT 1 FROM agencies WHERE id = ?", v.agency_id))) throw notFound("Agency");
}
/** after a brand / agency change: a deal pays from the agency only if it has one, and keeps only people who still fit */
async function tidyAgency(db: Db, id: number) {
  await db.run("UPDATE deals SET paid_by = 'brand' WHERE id = ? AND agency_id IS NULL AND paid_by = 'agency'", id);
  await db.run(`DELETE FROM deal_pocs WHERE deal_id = ? AND poc_id NOT IN (SELECT p.id FROM pocs p, deals d WHERE d.id = ? AND (p.brand_id = d.brand_id OR p.agency_id = d.agency_id))`, id, id);
}

export async function createDeal(db: Db, v: z.infer<typeof DealFields>, via = "Added") {
  await checkAgency(db, v);
  const brand_id = await brandIdFor(db, v.brand);
  const id = await db.insert("deals", { ...scalarCols(v), brand_id, status: "new", created_at: now(), updated_at: now() });
  await tidyAgency(db, id);
  await saveLists(db, id, { ...v, deliverables: v.deliverables ?? (await packageDeliverables(db, v.package)) ?? [{ kind: "reel", qty: 1 }] });
  await logEvent(db, { on: { type: "deal", id }, text: `➕ ${via}` });
  return id;
}

export const deals = router()
  .get("/", async c => {   // plain list; the dashboard's list page uses /views/deals
    const rows = await c.var.db.all<DealRow>("SELECT * FROM deals ORDER BY updated_at DESC"); return c.json(rows);
  })
  .get("/:id", async c => c.json(await getDeal(c.var.db, idParam(c))))
  .post("/", async c => {
    const v = await body(c, DealFields), db = c.var.db, id = await createDeal(db, v);
    return c.json(await getDeal(db, id), 201);
  })
  .patch("/:id", async c => {
    const id = idParam(c), v = await body(c, DealFields.partial()), db = c.var.db; const before = await getDeal(db, id);
    if (v.handover_via === "drive" && !(v.handover_url ?? before.handover_url)) throw new AppError("Paste the Google Drive link");
    await checkAgency(db, v);
    const cols = scalarCols(v); if (v.brand) cols.brand_id = await brandIdFor(db, v.brand);
    await db.update("deals", id, { ...cols, updated_at: now() }); await tidyAgency(db, id); await saveLists(db, id, v);
    const d = await getDeal(db, id); await syncFee(db, d);
    if (v.deliverables) await syncOwedConcepts(db, id);
    if ("product_received_at" in v || "return_product" in v || v.items) await productWorth(db, d);
    if (v.handover_via && v.handover_via !== before?.handover_via) await logEvent(db, { on: { type: "deal", id }, text: v.handover_via === "not_required" ? "📤 Content files: not needed"
      : `📤 Content files shared on ${({ drive: "Google Drive", whatsapp: "WhatsApp", email: "email", instagram: "Instagram" } as const)[v.handover_via]}${v.handover_url ? " · " + v.handover_url : ""}` });
    if (["show_in_kit", "kit_views"].some(k => k in v)) await bustPublic(c.env);
    return c.json(d);
  })
  .post("/:id/move", async c => {
    const id = idParam(c), { to } = await body(c, z.object({ to: z.enum(DEAL_STATUSES) })), db = c.var.db, d = await getDeal(db, id);
    const stage = (await stagesFor(db, [d])).get(id)!;
    const feePending = !!(await db.first("SELECT 1 FROM earnings WHERE deal_id = ? AND source = 'fee' AND status = 'pending'", id));
    const err = checkDealMove(d.status, to, stage, feePending); if (err) throw new AppError(err, 409);
    if (to === "closed") {   // every posted piece must have its link (Instagram post / story)
      const bad = await db.all<{ title: string }>("SELECT title FROM concepts c WHERE c.deal_id = ? AND c.status = 'posted' AND NOT EXISTS (SELECT 1 FROM reels r WHERE r.concept_id = c.id)", id);
      if (bad.length) throw new AppError(`Add the Instagram link for: ${bad.map(b => b.title.replace(/^.*? · /, "")).join(", ")}`, 409);
    }
    await db.update("deals", id, { status: to, hold_from: to === "hold" ? d.status : null, updated_at: now() });
    const after = await getDeal(db, id); await syncFee(db, after);
    if (to === "confirmed") await syncOwedConcepts(db, id);
    const words: Record<DealStatus, string> = { new: "Back to New", confirmed: "✅ Confirmed", hold: "⏸ Put on hold", closed: "🏁 Closed — all dues cleared", declined: "✖ Declined" };
    await logEvent(db, { on: { type: "deal", id }, kind: "status", text: d.status === "hold" && to !== "declined" ? `↺ Back from hold (${to})` : words[to] });
    await bustPublic(c.env); return c.json(after);
  })
  .post("/:id/product-received", async c => {
    const id = idParam(c), { at } = await body(c, z.object({ at: zMoment.optional() })), db = c.var.db;
    await db.update("deals", id, { product_received_at: at ?? now(), updated_at: now() });
    const d = await getDeal(db, id); await productWorth(db, d);
    await logEvent(db, { on: { type: "deal", id }, text: "📬 Product received", at: at ?? now() });
    return c.json(d);
  })
  .post("/:id/sync-concepts", async c => { const id = idParam(c); return c.json({ made: await syncOwedConcepts(c.var.db, id) }); })
  .delete("/:id", async c => {
    const id = idParam(c), db = c.var.db; await getDeal(db, id);
    await db.run("DELETE FROM events WHERE (entity_type = 'deal' AND entity_id = ?) OR (entity_type = 'concept' AND entity_id IN (SELECT id FROM concepts WHERE deal_id = ?))", id, id);
    await db.run("UPDATE reels SET concept_id = NULL WHERE concept_id IN (SELECT id FROM concepts WHERE deal_id = ?)", id);
    await db.run("DELETE FROM deals WHERE id = ?", id); await bustPublic(c.env); return c.json({ ok: true });
  });

/** barter: each product the brand sent counts at its worth once received (not if it goes back) */
async function productWorth(db: Db, d: DealRow) {
  if (!d.product_received_at) return;
  const items = await db.all<{ id: number; name: string | null; worth: number | null }>("SELECT id, name, worth FROM deal_items WHERE deal_id = ? AND worth > 0", d.id);
  for (const it of items) {
    const has = await db.first<{ id: number }>("SELECT id FROM earnings WHERE deal_item_id = ?", it.id);
    const status = d.return_product ? "cancelled" : "received";
    if (has) await db.run("UPDATE earnings SET status = ?, amount = ?, updated_at = ? WHERE id = ?", status, it.worth, now(), has.id);
    else await db.insert("earnings", { source: "product", deal_id: d.id, deal_item_id: it.id, brand_id: d.brand_id, amount: it.worth, label: it.name || "Product",
      earned_on: d.product_received_at.slice(0, 10), status, received_at: d.product_received_at, created_at: now(), updated_at: now() });
  }
}
