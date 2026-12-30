// Combined views: one endpoint per dashboard page. Pages never stitch entities together themselves.
import { router } from "../app.ts";
import { Db, json, today } from "../lib/db.ts";
import { idParam, notFound } from "../lib/http.ts";
import { historyOf } from "../lib/core.ts";
import { shapeBrand, type BrandRow } from "../modules/brands.ts";
import { stagesFor, getDeal, type DealRow } from "../modules/deals.ts";
import { conceptFull, getConcept, type ConceptRow } from "../modules/concepts.ts";
import { readProducts, visibleProductIds } from "../modules/products.ts";
import { readReels } from "../modules/reels.ts";
import { getAgency, pocsOf } from "../modules/agencies.ts";
import { readInvoices } from "../modules/invoices.ts";
import { readLeads } from "../modules/leads.ts";
import { CONCEPT_LABEL, isOpen } from "../domain/concept-flow.ts";

const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const monthStart = (d: string) => d.slice(0, 8) + "01";

async function dealList(db: Db, where = "1 = 1", ...args: unknown[]) {
  const rows = await db.all<DealRow & { brand: string; logo_key: string | null; agency: string | null }>(`SELECT d.*, b.name AS brand, b.logo_key, a.name AS agency
    FROM deals d JOIN brands b ON b.id = d.brand_id LEFT JOIN agencies a ON a.id = d.agency_id WHERE ${where} ORDER BY d.updated_at DESC`, ...args);
  const stages = await stagesFor(db, rows);
  const next = await db.all<{ deal_id: number; d: string }>(`SELECT deal_id, MIN(COALESCE(post_on, shoot_on)) AS d FROM concepts WHERE deal_id IS NOT NULL AND status NOT IN ('posted','dropped') GROUP BY deal_id`);
  return rows.map(d => ({ id: d.id, brand_id: d.brand_id, brand: d.brand, logo: d.logo_key ? `/media/${d.logo_key}` : null, type: d.type, package: d.package, fee: d.fee, status: d.status, agency_id: d.agency_id, agency: d.agency, paid_by: d.paid_by, handover_via: d.handover_via, created_by: (d as any).created_by ?? null,
    stage: stages.get(d.id)!, post_by: d.post_by, payment_due: d.payment_due, next_date: next.find(n => n.deal_id === d.id)?.d ?? d.post_by, updated_at: d.updated_at, created_at: d.created_at }));
}

async function conceptList(db: Db, where = "1 = 1", ...args: unknown[]) {
  const rows = await db.all<ConceptRow & { brand: string | null; products: number; reel_url: string | null }>(`SELECT c.*, b.name AS brand,
      (SELECT COUNT(*) FROM concept_products cp WHERE cp.concept_id = c.id) AS products, (SELECT url FROM reels r WHERE r.concept_id = c.id) AS reel_url
    FROM concepts c LEFT JOIN deals d ON d.id = c.deal_id LEFT JOIN brands b ON b.id = d.brand_id WHERE ${where}
    ORDER BY (c.deal_id IS NULL), COALESCE(c.post_on, '9999'), c.position, c.id DESC`, ...args);
  return rows.map(c => ({ ...c, status_label: CONCEPT_LABEL[c.status] }));
}

export const views = router()
  // ── Today: what needs doing
  .get("/today", async c => {
    const db = c.var.db, t = today(), week = addDays(t, 7);
    const open = await conceptList(db, "c.status NOT IN ('posted','dropped')");
    const deals = await dealList(db, "d.status IN ('new','confirmed','hold')");
    const money = await db.first<{ received: number; pending: number }>(`SELECT
        COALESCE(SUM(CASE WHEN status = 'received' AND COALESCE(substr(received_at,1,10), earned_on) >= ? THEN amount END), 0) AS received,
        COALESCE(SUM(CASE WHEN status = 'pending' THEN amount END), 0) AS pending FROM earnings WHERE status <> 'cancelled'`, monthStart(t));
    const due = await db.all(`SELECT e.*, b.name AS brand FROM earnings e LEFT JOIN brands b ON b.id = e.brand_id WHERE e.status = 'pending' AND e.source = 'fee' ORDER BY COALESCE(e.due_on, '9999')`);
    return c.json({
      today: t,
      shoot: open.filter(x => x.shoot_on && x.shoot_on <= week && ["idea", "planned", "to_shoot"].includes(x.status)),
      post: open.filter(x => x.post_on && x.post_on <= week && x.status !== "in_review"),
      review: open.filter(x => x.status === "in_review"),
      overdue: open.filter(x => x.post_on && x.post_on < t),
      late_deals: deals.filter(d => d.stage.late),
      new_deals: deals.filter(d => d.status === "new"),
      waiting_product: deals.filter(d => d.stage.stage === "waiting_product"),
      ...(await (async () => { const all = await readLeads(db);   // chats: they wrote last → reply; we wrote 3+ days ago with no answer → follow up
        return { reply_first: all.filter(l => l.ball === "reply_needed"), follow_ups: all.filter(l => l.ball === "follow_up_due").sort((a, b) => b.days - a.days),
          ready_to_convert: all.filter(l => l.ready_to_convert) }; })()),
      last_run: (await db.first<any>("SELECT id, started_at, finished_at, summary, notes FROM job_runs ORDER BY started_at DESC, id DESC LIMIT 1")) ?? null,
      files_to_share: deals.filter(d => d.stage.delivered && !d.handover_via),   // posted, but the brand hasn't got the content files yet
      payments_due: due,
      money: { this_month: money?.received ?? 0, pending: money?.pending ?? 0 },
    });
  })
  // ── Calendar: concept days + deal deadlines + payments due
  .get("/calendar", async c => {
    const db = c.var.db, from = c.req.query("from") || monthStart(today()), to = c.req.query("to") || addDays(from, 41);
    const cs = await conceptList(db, "c.status <> 'dropped' AND ((c.post_on BETWEEN ? AND ?) OR (c.shoot_on BETWEEN ? AND ?))", from, to, from, to);
    const unscheduled = await conceptList(db, "c.status NOT IN ('posted','dropped') AND c.post_on IS NULL");
    const deadlines = await db.all(`SELECT d.id AS deal_id, b.name AS brand, d.post_by, d.payment_due FROM deals d JOIN brands b ON b.id = d.brand_id
      WHERE d.status IN ('confirmed','hold') AND ((d.post_by BETWEEN ? AND ?) OR (d.payment_due BETWEEN ? AND ?))`, from, to, from, to);
    return c.json({ from, to, items: cs.flatMap(x => [
        ...(x.post_on && x.post_on >= from && x.post_on <= to ? [{ day: x.post_on, type: x.status === "posted" ? "posted" : "post", concept: x }] : []),
        ...(x.shoot_on && x.shoot_on >= from && x.shoot_on <= to && isOpen(x.status) ? [{ day: x.shoot_on, type: "shoot", concept: x }] : [])]),
      deadlines, unscheduled });
  })
  // ── Deals
  .get("/deals", async c => {
    const s = c.req.query("status"); const list = s ? await dealList(c.var.db, "d.status = ?", s) : await dealList(c.var.db);
    return c.json(list);
  })
  .get("/deals/:id", async c => {
    const db = c.var.db, id = idParam(c), d = await getDeal(db, id);
    const [brand, stage, deliverables, items, pocs, concepts, earnings, history, agreements] = await Promise.all([
      db.first<BrandRow>("SELECT * FROM brands WHERE id = ?", d.brand_id), stagesFor(db, [d]).then(m => m.get(id)!),
      db.all("SELECT * FROM deal_deliverables WHERE deal_id = ? ORDER BY id", id), db.all("SELECT * FROM deal_items WHERE deal_id = ? ORDER BY id", id),
      pocsOf(db, "id IN (SELECT poc_id FROM deal_pocs WHERE deal_id = ?)", id), conceptList(db, "c.deal_id = ?", id),
      db.all("SELECT * FROM earnings WHERE deal_id = ? ORDER BY earned_on", id), historyOf(db, { type: "deal", id }),
      db.all("SELECT id, token, active, signed_name, signed_at, created_at FROM agreements WHERE deal_id = ? ORDER BY id DESC", id),
    ]);
    const agency = d.agency_id ? await getAgency(db, d.agency_id) : null;
    // people who can be put on this deal: the brand's POCs, then the agency's
    const can = await pocsOf(db, "brand_id = ? OR agency_id = ?", d.brand_id, d.agency_id ?? -1);
    return c.json({ deal: { ...d, pitch_stats: json(d.pitch_stats, null) }, brand: brand && shapeBrand(brand), agency, stage, deliverables, items, pocs, poc_options: can,
      concepts: concepts.sort((a, b) => a.position - b.position), earnings, history, agreements, invoices: await readInvoices(db, "deal_id = ?", id) });
  })
  // ── Content
  .get("/concepts", async c => {
    const f = c.req.query("filter") || "open", from = c.req.query("from");
    const w = [f === "open" ? "c.status NOT IN ('posted','dropped')" : f === "all" ? "1 = 1" : "c.status = ?"]; const a: unknown[] = f === "open" || f === "all" ? [] : [f];
    if (from === "ours") w.push("c.deal_id IS NULL"); else if (from === "collab") w.push("c.deal_id IS NOT NULL");
    const counts = await c.var.db.all<{ status: string; n: number }>("SELECT status, COUNT(*) AS n FROM concepts GROUP BY status");
    return c.json({ items: await conceptList(c.var.db, w.join(" AND "), ...a), counts: Object.fromEntries(counts.map(x => [x.status, x.n])) });
  })
  .get("/concepts/:id", async c => {
    const db = c.var.db, id = idParam(c), cpt = await conceptFull(db, await getConcept(db, id));
    let deal = null;
    if (cpt.deal_id) { const d = await getDeal(db, cpt.deal_id), b = await db.first<{ name: string }>("SELECT name FROM brands WHERE id = ?", d.brand_id);
      deal = { id: d.id, brand: b?.name, package: d.package, post_by: d.post_by, shoot_by: d.shoot_by, brief_script: d.brief_script, brief_rules: d.brief_rules, requires_approval: !!d.requires_approval,
        deliverables: await db.all("SELECT kind, qty, label FROM deal_deliverables WHERE deal_id = ?", d.id) }; }
    const products = cpt.product_ids.length ? await readProducts(db, `p.id IN (${cpt.product_ids.map(() => "?").join(",")})`, ...cpt.product_ids) : [];
    return c.json({ concept: cpt, deal, products, history: await historyOf(db, { type: "concept", id }) });
  })
  // ── Brand: everything about one brand
  .get("/brands/:id", async c => {
    const db = c.var.db, id = idParam(c), b = await db.first<BrandRow>("SELECT * FROM brands WHERE id = ?", id); if (!b) throw notFound("Brand");
    const prods = await readProducts(db, "p.brand_id = ?", id), vis = await visibleProductIds(db), pids = prods.map(p => p.id);
    const reels = pids.length ? await readReels(db, `r.id IN (SELECT reel_id FROM reel_products WHERE product_id IN (${pids.map(() => "?").join(",")}))`, ...pids) : [];
    const items = [...pids.map(p => "p:" + p), ...(b.id ? ["b:" + b.id] : [])];
    const hits = items.length ? await db.all<{ kind: string; n: number }>(`SELECT kind, SUM(n) AS n FROM hits WHERE item IN (${items.map(() => "?").join(",")}) GROUP BY kind`, ...items) : [];
    return c.json({ brand: shapeBrand(b), pocs: await pocsOf(db, "brand_id = ?", id), deals: await dealList(db, "d.brand_id = ?", id), products: prods.map(p => ({ ...p, visible: vis.has(p.id) })), reels,
      earnings: await db.all("SELECT * FROM earnings WHERE brand_id = ? AND status <> 'cancelled' ORDER BY earned_on DESC", id),
      clicks: Object.fromEntries(hits.map(h => [h.kind, h.n])), history: await historyOf(db, { type: "brand", id }) });
  })
  // ── Agency: its people, its deals, the money from those deals
  .get("/agencies/:id", async c => {
    const db = c.var.db, id = idParam(c), a = await getAgency(db, id);
    const deals = await dealList(db, "d.agency_id = ?", id);
    const earnings = await db.all(`SELECT e.*, b.name AS brand FROM earnings e LEFT JOIN brands b ON b.id = e.brand_id
      WHERE e.status <> 'cancelled' AND e.deal_id IN (SELECT id FROM deals WHERE agency_id = ?) ORDER BY e.earned_on DESC`, id);
    const cuts = await db.first<{ known: number; total: number }>("SELECT COUNT(agency_cut) AS known, COALESCE(SUM(agency_cut), 0) AS total FROM deals WHERE agency_id = ?", id);
    return c.json({ agency: a, pocs: await pocsOf(db, "agency_id = ?", id), deals, earnings, cuts, history: await historyOf(db, { type: "agency", id }) });
  })
  // ── Activity: what was added, by whom (you / Claude / the inbox job / the website)
  .get("/activity", async c => {
    const db = c.var.db, by = c.req.query("by") || "claude", w = by === "all" ? "created_by IS NOT NULL" : "created_by = ?", a = by === "all" ? [] : [by];
    const parts = [["brand", "brands", "name", "'/brands/' || id"], ["agency", "agencies", "name", "'/agencies/' || id"], ["poc", "pocs", "name || COALESCE(' · ' || role, '')", "CASE WHEN agency_id IS NOT NULL THEN '/agencies/' || agency_id ELSE '/brands/' || brand_id END"],
      ["deal", "deals", "(SELECT name FROM brands b WHERE b.id = brand_id)", "'/deals/' || id"], ["content", "concepts", "title", "'/content/' || id"], ["product", "products", "name", "'/products/' || id"],
      ["lead", "leads", "name || COALESCE(' — ' || summary, '')", "'/leads'"], ["invoice", "invoices", "COALESCE(number, 'Draft') || ' · ' || bill_to_name", "'/invoices/' || id"]];
    const made = (await Promise.all(parts.map(([kind, t, label, link]) =>   // one query per table (D1 caps UNIONs)
      db.all<{ at: string }>(`SELECT '${kind}' AS kind, id, ${label} AS label, ${link} AS link, created_by, created_at AS at FROM ${t} WHERE ${w} ORDER BY created_at DESC LIMIT 200`, ...a))))
      .flat().sort((x, y) => y.at.localeCompare(x.at)).slice(0, 400);
    const notes = await db.all(`SELECT 'history' AS kind, id, text AS label, entity_type, entity_id, created_by, created_at AS at FROM events WHERE ${w} AND kind <> 'status' ORDER BY created_at DESC LIMIT 400`, ...a);
    const linkOf = (t: string, id: number) => ({ deal: `/deals/${id}`, concept: `/content/${id}`, brand: `/brands/${id}`, agency: `/agencies/${id}`, product: `/products/${id}` } as Record<string, string>)[t] || null;
    return c.json({ by, made, history: notes.map((n: any) => ({ ...n, link: linkOf(n.entity_type, n.entity_id) })) });
  })
  // ── Earnings summary
  .get("/earnings", async c => {
    const db = c.var.db, from = c.req.query("from") || "2000-01-01", to = c.req.query("to") || "9999-12-31";
    const lines = await db.all<any>(`SELECT e.*, b.name AS brand, d.type AS deal_type, ag.name AS agency FROM earnings e LEFT JOIN brands b ON b.id = e.brand_id LEFT JOIN deals d ON d.id = e.deal_id
      LEFT JOIN agencies ag ON ag.id = e.agency_id
      WHERE e.status <> 'cancelled' AND e.earned_on BETWEEN ? AND ? ORDER BY e.earned_on DESC, e.id DESC`, from, to);
    const sum = (f: (l: any) => boolean) => lines.filter(f).reduce((t, l) => t + l.amount, 0);
    const by = (k: (l: any) => string) => Object.entries(lines.reduce((m: Record<string, { received: number; pending: number }>, l) => {
      const g = (m[k(l)] ??= { received: 0, pending: 0 }); g[l.status === "received" ? "received" : "pending"] += l.amount; return m; }, {})).map(([key, v]) => ({ key, ...v }));
    return c.json({ from, to, total: sum(() => true), received: sum(l => l.status === "received"), pending: sum(l => l.status === "pending"),
      by_source: by(l => l.source), by_type: by(l => l.deal_type || l.source), by_month: by(l => l.earned_on.slice(0, 7)).sort((a, b) => b.key.localeCompare(a.key)),
      by_brand: by(l => l.brand || "—").sort((a, b) => b.received + b.pending - a.received - a.pending), lines: lines.map(l => ({ ...l, extra: json(l.extra, {}) })) });
  });
