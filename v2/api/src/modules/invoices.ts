// Invoices: drafts you edit, then "issue" — the next number in the financial year's series, frozen, with a private link.
// An issued invoice never changes: cancel it and issue a replacement. Paid / part paid / overdue come from the deal's fee earnings.
import { z } from "zod";
import { router } from "../app.ts";
import { Db, json, now, today } from "../lib/db.ts";
import { AppError, body, idParam, notFound, opt, zDay, zText } from "../lib/http.ts";
import { logEvent } from "../lib/core.ts";
import { getDeal } from "./deals.ts";
import { getSetting } from "./content.ts";

export interface InvoiceRow {
  id: number; deal_id: number | null; number: string | null; fy: string | null; seq: number | null; status: "draft" | "issued" | "cancelled";
  bill_to_type: "brand" | "agency" | "other"; brand_id: number | null; agency_id: number | null; bill_to_name: string; bill_to_attn: string | null;
  bill_to_address: string | null; bill_to_gstin: string | null; bill_to_email: string | null; issue_date: string; due_date: string | null; tds_pct: number | null; notes: string | null;
  issuer: string | null; token: string | null; issued_at: string | null; cancelled_at: string | null; cancel_reason: string | null; replaces_id: number | null; created_at: string; updated_at: string;
}
export interface Line { id?: number; description: string; qty: number; rate: number }

/** Indian financial year of a date: 2026-12-30 → "26-27", 2027-03-31 → "26-27", 2027-04-01 → "27-28" */
export const fyOf = (day: string) => { const y = +day.slice(0, 4), m = +day.slice(5, 7), s = m >= 4 ? y : y - 1; return `${String(s % 100).padStart(2, "0")}-${String((s + 1) % 100).padStart(2, "0")}`; };
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const KIND_WORD: Record<string, [string, string]> = { reel: ["reel", "reels"], post: ["post", "posts"], story: ["story", "stories"] };
const TYPE_WORD: Record<string, string> = { collab: "Instagram collaboration", ugc: "UGC content", pr: "PR feature", campaign: "Campaign", shoutout: "Shoutout" };

export function totals(lines: Line[], tds_pct: number | null) {
  const subtotal = lines.reduce((t, l) => t + Math.round(l.qty * l.rate), 0), tds = tds_pct ? Math.round(subtotal * tds_pct / 100) : 0;
  return { subtotal, tds, payable: subtotal - tds };
}

/** issued invoices of a deal share its received fee money, oldest first */
async function paymentState(db: Db, invs: (InvoiceRow & { payable: number })[]) {
  const out = new Map<number, { received: number; state: string }>(), t = today();
  const byDeal = new Map<number, (InvoiceRow & { payable: number })[]>();
  for (const i of invs) if (i.status === "issued" && i.deal_id) byDeal.set(i.deal_id, [...(byDeal.get(i.deal_id) ?? []), i]);
  for (const [dealId, list] of byDeal) {
    let left = (await db.first<{ n: number }>("SELECT COALESCE(SUM(amount), 0) AS n FROM earnings WHERE deal_id = ? AND source = 'fee' AND status = 'received'", dealId))!.n;
    for (const i of list.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.id - b.id)) { const r = Math.min(left, i.payable); left -= r; out.set(i.id, { received: r, state: "" }); }
  }
  for (const i of invs) {
    const r = out.get(i.id)?.received ?? 0;
    const state = i.status !== "issued" ? i.status : i.payable > 0 && r >= i.payable ? "paid" : i.due_date && i.due_date < t ? "overdue" : r > 0 ? "part_paid" : "issued";
    out.set(i.id, { received: r, state });
  }
  return out;
}

interface Party { name: string; legal_name: string | null; address: string | null; gstin: string | null; billing_email: string | null; email: string | null }
async function partyOf(db: Db, i: Pick<InvoiceRow, "bill_to_type" | "brand_id" | "agency_id">) {
  if (i.bill_to_type === "agency" && i.agency_id) return db.first<Party>("SELECT name, legal_name, address, gstin, billing_email, email FROM agencies WHERE id = ?", i.agency_id);
  if (i.bill_to_type === "brand" && i.brand_id) return db.first<Party>("SELECT name, legal_name, address, gstin, billing_email, email FROM brands WHERE id = ?", i.brand_id);
  return null;
}
/** a draft shows the brand's / agency's saved billing details wherever the draft itself leaves them empty (issued invoices keep what they had) */
function withParty(i: InvoiceRow, p: Party | null): InvoiceRow {
  if (i.status !== "draft" || !p) return i;
  return { ...i, bill_to_name: p.legal_name && i.bill_to_name === p.name ? p.legal_name : i.bill_to_name,
    bill_to_address: i.bill_to_address || p.address, bill_to_gstin: i.bill_to_gstin || p.gstin, bill_to_email: i.bill_to_email || p.billing_email || p.email };
}

export interface Missing { what: string; where: "me" | "party" | "invoice"; required: boolean }
/** what an invoice still needs before it's good to send */
export function missingFor(i: Pick<InvoiceRow, "bill_to_name" | "bill_to_address" | "bill_to_email" | "bill_to_type" | "due_date">, subtotal: number, lines: number, me: Record<string, any>): Missing[] {
  const m: Missing[] = [], need = (ok: unknown, what: string, where: Missing["where"], required = true) => { if (!ok) m.push({ what, where, required }); };
  const bank = me.bank || {};
  need(me.name?.trim(), "Your name", "me"); need(me.pan?.trim(), "Your PAN (brands need it for TDS)", "me"); need(me.address?.trim(), "Your address", "me");
  need((bank.account_number && bank.ifsc) || me.upi, "How to pay you — bank account + IFSC, or UPI", "me");
  need(me.email || me.phone, "Your email or phone", "me", false);
  const who = i.bill_to_type === "agency" ? "agency" : "brand";
  need(i.bill_to_name?.trim(), `Who it's billed to`, "party"); need(i.bill_to_address?.trim(), `The ${who}'s billing address`, "party", false);
  need(i.bill_to_email?.trim(), `The ${who}'s billing email`, "party", false);
  need(lines && subtotal > 0, "At least one line with an amount", "invoice"); need(i.due_date, "A due date", "invoice", false);
  return m;
}

export async function readInvoices(db: Db, where = "1 = 1", ...args: unknown[]) {
  const raw = await db.all<InvoiceRow>(`SELECT * FROM invoices WHERE ${where} ORDER BY COALESCE(issue_date, created_at) DESC, id DESC`, ...args);
  const rows = await Promise.all(raw.map(async r => withParty(r, r.status === "draft" ? await partyOf(db, r) : null)));
  const me = await getSetting<Record<string, any>>(db, "invoice_profile", {});
  const lines = rows.length ? await db.all<Line & { invoice_id: number }>(`SELECT * FROM invoice_lines WHERE invoice_id IN (${rows.map(() => "?").join(",")}) ORDER BY position, id`, ...rows.map(r => r.id)) : [];
  const withMoney = rows.map(r => { const ls = lines.filter(l => l.invoice_id === r.id); return { ...r, lines: ls, ...totals(ls, r.tds_pct) }; });
  const pay = await paymentState(db, withMoney);
  return withMoney.map(r => ({ ...r, issuer: json(r.issuer, null), received: pay.get(r.id)!.received, state: pay.get(r.id)!.state,
    missing: r.status === "draft" ? missingFor(r, r.subtotal, r.lines.length, me) : [] }));
}
export async function getInvoice(db: Db, id: number) { const [i] = await readInvoices(db, "id = ?", id); if (!i) throw notFound("Invoice"); return i; }

const LineIn = z.object({ description: zText(500).min(1), qty: z.number().min(0).max(1e6).default(1), rate: z.number().int().min(0).max(1e9) });
const InvoiceIn = z.object({
  deal_id: opt(z.number().int()), bill_to_type: z.enum(["brand", "agency", "other"]).optional(), brand_id: opt(z.number().int()), agency_id: opt(z.number().int()),
  bill_to_name: zText(200).min(1), bill_to_attn: opt(zText(120)), bill_to_address: opt(zText(1000)), bill_to_gstin: opt(zText(20)), bill_to_email: opt(zText(120)),
  issue_date: zDay.optional(), due_date: opt(zDay), tds_pct: opt(z.number().min(0).max(30)), notes: opt(zText(4000)), lines: z.array(LineIn).max(40).optional(),
});

async function saveLines(db: Db, id: number, lines?: z.infer<typeof LineIn>[]) {
  if (!lines) return;
  await db.batch([db.stmt("DELETE FROM invoice_lines WHERE invoice_id = ?", id),
    ...lines.map((l, i) => db.stmt("INSERT INTO invoice_lines (invoice_id, position, description, qty, rate) VALUES (?, ?, ?, ?, ?)", id, i, l.description, l.qty, l.rate))]);
}

/** a draft filled in from a deal: bills whoever pays us, one line for the fee; notes left empty */
export async function draftFromDeal(db: Db, dealId: number) {
  const d = await getDeal(db, dealId), brand = (await db.first<{ name: string }>("SELECT name FROM brands WHERE id = ?", d.brand_id))!.name;
  const agency = d.paid_by === "agency" && d.agency_id ? await db.first<{ id: number; name: string }>("SELECT id, name FROM agencies WHERE id = ?", d.agency_id) : null;
  const who = agency ? { bill_to_type: "agency" as const, agency_id: agency.id, brand_id: d.brand_id, bill_to_name: agency.name } : { bill_to_type: "brand" as const, brand_id: d.brand_id, agency_id: null, bill_to_name: brand };
  // their address / GSTIN / email come from the brand's (or agency's) saved details when the invoice is read — see withParty
  // their address / GSTIN / email: from the last invoice to the same party
  const last = await db.first<InvoiceRow>(`SELECT * FROM invoices WHERE ${agency ? "agency_id = ? AND bill_to_type = 'agency'" : "brand_id = ? AND bill_to_type = 'brand'"} ORDER BY id DESC LIMIT 1`, agency ? agency.id : d.brand_id);
  const poc = await db.first<{ name: string; email: string | null }>(`SELECT p.name, p.email FROM pocs p JOIN deal_pocs dp ON dp.poc_id = p.id WHERE dp.deal_id = ? AND ${agency ? "p.agency_id = ?" : "p.brand_id = ?"} ORDER BY p.id LIMIT 1`, dealId, agency ? agency.id : d.brand_id);
  const dl = await db.all<{ kind: string; qty: number; label: string | null; rate: number | null }>("SELECT kind, qty, label, rate FROM deal_deliverables WHERE deal_id = ? ORDER BY id", dealId);
  const what = dl.map(x => x.kind === "other" ? x.label : `${x.qty} ${KIND_WORD[x.kind]?.[x.qty === 1 ? 0 : 1] ?? x.kind}`).filter(Boolean).join(" + ");
  const t = today();
  const terms = (await db.first<{ payment_days: number | null }>(`SELECT payment_days FROM ${agency ? "agencies" : "brands"} WHERE id = ?`, agency ? agency.id : d.brand_id))?.payment_days;
  return { deal_id: dealId, ...who, bill_to_attn: poc?.name ?? last?.bill_to_attn ?? null, bill_to_address: null, bill_to_gstin: null, bill_to_email: poc?.email ?? null, issue_date: t, due_date: d.payment_due && d.payment_due >= t ? d.payment_due : addDays(t, terms ?? 15), tds_pct: null,
    notes: null,   // no prefilled notes — you add your own if you want
    lines: invoiceLines(d, brand, what, dl) };
}

const NAME: Record<string, [string, string]> = { reel: ["Instagram reel", "Instagram reels"], post: ["Instagram post", "Instagram posts"], story: ["Instagram story", "Instagram stories"] };
/** deliverables with their own charges → one line each (plus a line for any rest of the agreed fee); otherwise one line for the fee */
function invoiceLines(d: { fee: number | null; package: string | null; type: string }, brand: string, what: string, dl: { kind: string; qty: number; label: string | null; rate: number | null }[]) {
  const priced = dl.filter(x => x.rate != null && x.rate > 0);
  if (!priced.length) return [{ description: `${d.package || TYPE_WORD[d.type]} for ${brand}${what ? ` — ${what}` : ""}`, qty: 1, rate: d.fee ?? 0 }];
  const lines = priced.map(x => ({ description: x.kind === "other" ? (x.label || "Other") : `${NAME[x.kind]?.[x.qty === 1 ? 0 : 1] ?? x.kind} for ${brand}${x.label ? ` — ${x.label}` : ""}`, qty: x.qty, rate: x.rate! }));
  const sum = lines.reduce((t, l) => t + l.qty * l.rate, 0);
  if ((d.fee ?? 0) > sum) lines.push({ description: `${d.package || TYPE_WORD[d.type]} — rest of the agreed fee`, qty: 1, rate: (d.fee ?? 0) - sum });
  return lines;
}

async function create(db: Db, v: z.infer<typeof InvoiceIn>) {
  const { lines, ...cols } = v;
  const id = await db.insert("invoices", { ...cols, bill_to_type: cols.bill_to_type ?? "brand", issue_date: cols.issue_date ?? today(), status: "draft", created_at: now(), updated_at: now() });
  await saveLines(db, id, lines ?? []); return id;
}
const draftOnly = (i: { status: string }) => { if (i.status !== "draft") throw new AppError("An issued invoice can't be changed — cancel it and make a new one", 409); };

export const invoices = router()
  .get("/", async c => { const deal = c.req.query("deal_id"); return c.json(deal ? await readInvoices(c.var.db, "deal_id = ?", +deal) : await readInvoices(c.var.db)); })
  .get("/draft-from-deal/:id", async c => c.json(await draftFromDeal(c.var.db, idParam(c))))   // preview only, nothing saved
  .get("/:id", async c => c.json(await getInvoice(c.var.db, idParam(c))))
  .get("/:id/preview", async c => {   // the invoice page exactly as the brand will see it — works for drafts too (dashboard only)
    const db = c.var.db, i = await getInvoice(db, idParam(c));
    return c.json(pageView(i, i.status === "draft" ? await getSetting(db, "invoice_profile", {}) : i.issuer));
  })
  .post("/", async c => {
    const v = await body(c, InvoiceIn), db = c.var.db; if (v.deal_id) await getDeal(db, v.deal_id);
    return c.json(await getInvoice(db, await create(db, v)), 201);
  })
  .post("/from-deal/:id", async c => {   // a draft filled in from the deal
    const db = c.var.db; return c.json(await getInvoice(db, await create(db, InvoiceIn.parse(await draftFromDeal(db, idParam(c))))), 201);
  })
  .patch("/:id", async c => {
    const id = idParam(c), v = await body(c, InvoiceIn.partial()), db = c.var.db; draftOnly(await getInvoice(db, id));
    const { lines, ...cols } = v; await db.update("invoices", id, { ...cols, updated_at: now() }); await saveLines(db, id, lines);
    return c.json(await getInvoice(db, id));
  })
  .post("/:id/issue", async c => {   // the next number in this financial year, frozen from now on
    const id = idParam(c), db = c.var.db, inv = await getInvoice(db, id); draftOnly(inv);
    const me = await getSetting<Record<string, any>>(db, "invoice_profile", {});
    const req = inv.missing.filter(x => x.required);
    if (req.length) throw new AppError(`Still missing: ${req.map(x => x.what).join("; ")}`, 409);
    const fy = fyOf(inv.issue_date), seq = ((await db.first<{ n: number }>("SELECT MAX(seq) AS n FROM invoices WHERE fy = ?", fy))?.n ?? 0) + 1;
    const number = `${(me.prefix || "INV").toString().trim().toUpperCase()}/${fy}/${String(seq).padStart(3, "0")}`, token = crypto.randomUUID().replace(/-/g, "");
    await db.run(`UPDATE invoices SET status = 'issued', fy = ?, seq = ?, number = ?, token = ?, issuer = ?, issued_at = ?, updated_at = ?,
        bill_to_name = ?, bill_to_address = ?, bill_to_gstin = ?, bill_to_email = ? WHERE id = ? AND status = 'draft'`,   // freeze the details it shows now
      fy, seq, number, token, JSON.stringify(me), now(), now(), inv.bill_to_name, inv.bill_to_address, inv.bill_to_gstin, inv.bill_to_email, id);
    if (inv.deal_id) await logEvent(db, { on: { type: "deal", id: inv.deal_id }, text: `🧾 Invoice ${number} issued · ₹${inv.payable.toLocaleString("en-IN")}` });
    return c.json(await getInvoice(db, id));
  })
  .post("/:id/cancel", async c => {
    const id = idParam(c), { reason } = await body(c, z.object({ reason: opt(zText(300)) })), db = c.var.db, inv = await getInvoice(db, id);
    if (inv.status !== "issued") throw new AppError(inv.status === "draft" ? "A draft can just be deleted" : "Already cancelled", 409);
    await db.update("invoices", id, { status: "cancelled", cancelled_at: now(), cancel_reason: reason ?? null, updated_at: now() });
    if (inv.deal_id) await logEvent(db, { on: { type: "deal", id: inv.deal_id }, text: `🧾 Invoice ${inv.number} cancelled${reason ? ` — ${reason}` : ""}` });
    return c.json(await getInvoice(db, id));
  })
  .post("/:id/copy", async c => {   // a new draft with the same details (e.g. to replace a cancelled one)
    const id = idParam(c), db = c.var.db, i = await getInvoice(db, id);
    const nid = await create(db, { deal_id: i.deal_id, bill_to_type: i.bill_to_type, brand_id: i.brand_id, agency_id: i.agency_id, bill_to_name: i.bill_to_name, bill_to_attn: i.bill_to_attn,
      bill_to_address: i.bill_to_address, bill_to_gstin: i.bill_to_gstin, bill_to_email: i.bill_to_email, issue_date: today(), due_date: i.due_date && i.due_date >= today() ? i.due_date : addDays(today(), 15),
      tds_pct: i.tds_pct, notes: i.notes, lines: i.lines.map(l => ({ description: l.description, qty: l.qty, rate: l.rate })) });
    if (i.status === "cancelled") await db.update("invoices", nid, { replaces_id: i.id });
    return c.json(await getInvoice(db, nid), 201);
  })
  .delete("/:id", async c => { const id = idParam(c), db = c.var.db; draftOnly(await getInvoice(db, id)); await db.run("DELETE FROM invoices WHERE id = ?", id); return c.json({ ok: true }); });

/** what the invoice page shows (issuer = your saved details when it was issued; for a draft, your details right now) */
function pageView(i: Awaited<ReturnType<typeof getInvoice>>, issuer: unknown) {
  return { number: i.number ?? "DRAFT", draft: i.status === "draft", status: i.state, issue_date: i.issue_date, due_date: i.due_date, issuer,
    bill_to: { name: i.bill_to_name, attn: i.bill_to_attn, address: i.bill_to_address, gstin: i.bill_to_gstin, email: i.bill_to_email },
    lines: i.lines.map(l => ({ description: l.description, qty: l.qty, rate: l.rate, amount: Math.round(l.qty * l.rate) })), subtotal: i.subtotal, tds_pct: i.tds_pct, tds: i.tds, payable: i.payable,
    received: i.received, notes: i.notes, cancelled: i.status === "cancelled" ? { at: i.cancelled_at } : null };
}

/** public: the invoice page the brand opens (issued or cancelled only — drafts have no link) */
export const invoicePublic = router().get("/:token", async c => {
  const db = c.var.db, r = await db.first<{ id: number }>("SELECT id FROM invoices WHERE token = ? AND status <> 'draft'", c.req.param("token")); if (!r) throw notFound("Invoice");
  const i = await getInvoice(db, r.id); return c.json(pageView(i, i.issuer));
});
