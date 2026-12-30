// Earnings: one line per bit of money. Fees + product worth come from deals; affiliate / other by hand; Amazon from its CSV.
import { z } from "zod";
import { router } from "../app.ts";
import { Db, json, now, today } from "../lib/db.ts";
import { AppError, body, idParam, notFound, opt, zDay, zMoment, zMoney, zText } from "../lib/http.ts";
import { logEvent } from "../lib/core.ts";
import { asinOf } from "../lib/scrape.ts";

const EarningIn = z.object({
  source: z.enum(["affiliate", "other"]), amount: zMoney, label: opt(zText(120)), earned_on: zDay, due_on: opt(zDay),
  deal_id: opt(z.number().int()), brand_id: opt(z.number().int()), product_id: opt(z.number().int()), notes: opt(zText(2000)),
  status: z.enum(["pending", "received"]).default("pending"), received_at: opt(zMoment), ref: opt(zText(120)),
});

// ───────────── Amazon Associates CSV
// The "Earnings" report (Reports → Earnings → Download CSV). Columns are found by name, so small format changes don't break it.
function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true; else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}
const num = (v?: string) => { const n = parseFloat(String(v ?? "").replace(/[₹,\s]|Rs\.?/gi, "")); return isFinite(n) ? n : 0; };
function toDay(v: string): string | null {
  const s = v.trim(); let m;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/))) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;   // Amazon.in uses DD/MM/YYYY
  const d = Date.parse(s); return isNaN(d) ? null : new Date(d).toISOString().slice(0, 10);
}
export interface AmazonLine { asin: string; name: string; tag: string; day: string; items: number; returns: number; revenue: number; fee: number }
export function parseAmazon(text: string): AmazonLine[] {
  const rows = parseCsv(text.replace(/^\uFEFF/, ""));
  const hi = rows.findIndex(r => r.some(c => /^asin$/i.test(c.trim())) && r.some(c => /fee|earning/i.test(c)));
  if (hi < 0) throw new AppError("That doesn't look like the Amazon Associates earnings CSV (no ASIN / Ad Fees columns)");
  const h = rows[hi].map(c => c.trim().toLowerCase()), col = (...re: RegExp[]) => h.findIndex(c => re.some(r => r.test(c)));
  const C = { asin: col(/^asin$/), name: col(/^(name|title|product)/), tag: col(/tracking/), day: col(/date shipped|shipped|date/), items: col(/items shipped|^items/),
    returns: col(/returns?$/), revenue: col(/revenue/), fee: col(/ad fees|earnings|fee/) };
  if (C.fee < 0 || C.day < 0) throw new AppError("Couldn't find the date or fee columns in that CSV");
  return rows.slice(hi + 1).map(r => ({ asin: (r[C.asin] || "").trim(), name: (r[C.name] || "").trim(), tag: (r[C.tag] || "").trim(), day: toDay(r[C.day] || "") || "",
    items: num(r[C.items]), returns: num(r[C.returns]), revenue: num(r[C.revenue]), fee: num(r[C.fee]) })).filter(l => l.day && (l.fee || l.items));
}

async function importAmazon(db: Db, lines: AmazonLine[]) {
  // one earning per month × ASIN × tracking tag (fees in ₹, rounded); re-importing a month replaces it
  const byAsin = new Map<string, number>();
  for (const l of await db.all<{ product_id: number; url: string }>("SELECT product_id, url FROM product_links")) { const a = asinOf(l.url); if (a) byAsin.set(a.toUpperCase(), l.product_id); }
  const groups = new Map<string, AmazonLine & { month: string }>();
  for (const l of lines) { const month = l.day.slice(0, 7), k = `${month}|${l.asin}|${l.tag}`, g = groups.get(k);
    if (g) { g.items += l.items; g.returns += l.returns; g.revenue += l.revenue; g.fee += l.fee; if (l.day > g.day) g.day = l.day; } else groups.set(k, { ...l, month }); }
  const months = [...new Set([...groups.values()].map(g => g.month))];
  const st = months.map(m => db.stmt("DELETE FROM earnings WHERE batch = ? AND status = 'pending'", `amazon:${m}`));
  const received = new Set((await db.all<{ batch: string }>(`SELECT DISTINCT batch FROM earnings WHERE status = 'received' AND batch LIKE 'amazon:%'`)).map(r => r.batch));
  let n = 0, total = 0;
  for (const g of groups.values()) {
    if (received.has(`amazon:${g.month}`)) continue;   // a month already paid out stays as it is
    const pid = byAsin.get(g.asin.toUpperCase()) ?? null, amount = Math.round(g.fee);
    st.push(db.stmt(`INSERT INTO earnings (source, product_id, brand_id, amount, label, earned_on, status, batch, extra, created_at, updated_at)
      VALUES ('amazon', ?, (SELECT brand_id FROM products WHERE id = ?), ?, ?, ?, 'pending', ?, ?, ?, ?)`, pid, pid, amount, g.name.slice(0, 120) || g.asin, g.day, `amazon:${g.month}`,
      JSON.stringify({ asin: g.asin, tag: g.tag, items: g.items, returns: g.returns, revenue: Math.round(g.revenue) }), now(), now()));
    n++; total += amount;
  }
  await db.batch(st);
  return { months, lines: n, total, skipped: months.filter(m => received.has(`amazon:${m}`)) };
}

export const earnings = router()
  .get("/", async c => {
    const q = c.req.query(), w: string[] = ["1 = 1"], a: unknown[] = [];
    if (q.from) { w.push("e.earned_on >= ?"); a.push(q.from); } if (q.to) { w.push("e.earned_on <= ?"); a.push(q.to); }
    if (q.source) { w.push("e.source = ?"); a.push(q.source); } if (q.deal_id) { w.push("e.deal_id = ?"); a.push(+q.deal_id); }
    const rows = await c.var.db.all<any>(`SELECT e.*, b.name AS brand FROM earnings e LEFT JOIN brands b ON b.id = e.brand_id WHERE ${w.join(" AND ")} ORDER BY e.earned_on DESC, e.id DESC`, ...a);
    return c.json(rows.map(r => ({ ...r, extra: json(r.extra, {}) })));
  })
  .post("/", async c => {
    const v = await body(c, EarningIn), db = c.var.db;
    if (v.deal_id && !v.brand_id) v.brand_id = (await db.first<{ brand_id: number }>("SELECT brand_id FROM deals WHERE id = ?", v.deal_id))?.brand_id ?? null;
    const id = await db.insert("earnings", { ...v, received_at: v.status === "received" ? v.received_at ?? now() : null, created_at: now(), updated_at: now() });
    if (v.deal_id) await logEvent(db, { on: { type: "deal", id: v.deal_id }, text: `💰 ${v.label || v.source} · ₹${v.amount.toLocaleString("en-IN")} added` });
    return c.json(await db.first("SELECT * FROM earnings WHERE id = ?", id), 201);
  })
  .patch("/:id", async c => {
    const id = idParam(c), db = c.var.db, e = await db.first<{ source: string }>("SELECT source FROM earnings WHERE id = ?", id); if (!e) throw notFound("Earning");
    const v = await body(c, EarningIn.partial().omit({ source: true }));
    if (e.source === "fee" && "amount" in v) throw new AppError("Change the fee on the deal", 409);
    await db.update("earnings", id, { ...v, updated_at: now() }); return c.json(await db.first("SELECT * FROM earnings WHERE id = ?", id));
  })
  .post("/:id/receive", async c => {   // {at, ref, amount?} — money landed; an amount below what's due records a part payment
    const id = idParam(c), v = await body(c, z.object({ at: zMoment.optional(), ref: opt(zText(120)), notes: opt(zText(2000)), amount: zMoney.optional() })), db = c.var.db;
    const e = await db.first<any>("SELECT * FROM earnings WHERE id = ?", id); if (!e) throw notFound("Earning");
    if (e.status !== "pending") throw new AppError("This is already received", 409);
    const at = v.at ?? now(), part = v.amount != null && v.amount > 0 && v.amount < e.amount ? v.amount : null;
    if (v.amount != null && v.amount > e.amount) throw new AppError(`That's more than what's due (₹${e.amount.toLocaleString("en-IN")})`);
    if (part) {   // a received line for this payment; the pending line keeps the balance
      await db.insert("earnings", { source: e.source, deal_id: e.deal_id, deal_item_id: null, brand_id: e.brand_id, product_id: e.product_id, amount: part, label: `${(e.label || "Payment").replace(/ · balance$/, "")} · part`,
        earned_on: at.slice(0, 10), status: "received", received_at: at, ref: v.ref ?? null, notes: v.notes ?? null, created_at: now(), updated_at: now() });
      await db.update("earnings", id, { amount: e.amount - part, label: `${(e.label || "Payment").replace(/ · balance$/, "")} · balance`, updated_at: now() });
    } else await db.update("earnings", id, { status: "received", received_at: at, ref: v.ref ?? null, ...(v.notes ? { notes: v.notes } : {}), updated_at: now() });
    const amt = part ?? e.amount;
    if (e.deal_id) await logEvent(db, { on: { type: "deal", id: e.deal_id }, at, text: `💸 ${part ? "Part payment" : "Payment"} received · ₹${amt.toLocaleString("en-IN")}${v.ref ? " · " + v.ref : ""}${part ? ` · ₹${(e.amount - part).toLocaleString("en-IN")} still due` : ""}` });
    return c.json(await db.first("SELECT * FROM earnings WHERE id = ?", id));
  })
  .post("/:id/unreceive", async c => {   // undo a payment; a part payment goes back onto what's due
    const id = idParam(c), db = c.var.db, e = await db.first<any>("SELECT * FROM earnings WHERE id = ?", id); if (!e) throw notFound("Earning");
    const pend = e.deal_id ? await db.first<{ id: number; amount: number }>("SELECT id, amount FROM earnings WHERE source = ? AND deal_id = ? AND status = 'pending'", e.source, e.deal_id) : null;
    if (pend && e.status === "received") { await db.run("UPDATE earnings SET amount = amount + ?, updated_at = ? WHERE id = ?", e.amount, now(), pend.id); await db.run("DELETE FROM earnings WHERE id = ?", id); return c.json({ merged: pend.id }); }
    await db.update("earnings", id, { status: "pending", received_at: null, updated_at: now() }); return c.json(await db.first("SELECT * FROM earnings WHERE id = ?", id));
  })
  .delete("/:id", async c => {
    const id = idParam(c), db = c.var.db, e = await db.first<{ source: string }>("SELECT source FROM earnings WHERE id = ?", id); if (!e) throw notFound("Earning");
    if (e.source === "fee" || e.source === "product") throw new AppError("This comes from the deal — change the deal instead", 409);
    await db.run("DELETE FROM earnings WHERE id = ?", id); return c.json({ ok: true });
  })
  .post("/import/amazon", async c => {   // {csv: text, preview?: true}
    const v = await body(c, z.object({ csv: z.string().min(10).max(5e6), preview: z.boolean().optional() }));
    const lines = parseAmazon(v.csv);
    if (v.preview) { const total = Math.round(lines.reduce((t, l) => t + l.fee, 0)); return c.json({ lines: lines.length, total, months: [...new Set(lines.map(l => l.day.slice(0, 7)))] }); }
    return c.json(await importAmazon(c.var.db, lines));
  })
  .post("/amazon/:month/receive", async c => {   // Amazon paid a month out (YYYY-MM)
    const m = c.req.param("month"); if (!/^\d{4}-\d{2}$/.test(m)) throw new AppError("Month as YYYY-MM");
    const v = await body(c, z.object({ at: zMoment.optional(), ref: opt(zText(120)) }));
    await c.var.db.run("UPDATE earnings SET status = 'received', received_at = ?, ref = ?, updated_at = ? WHERE batch = ? AND status = 'pending'", v.at ?? now(), v.ref ?? null, now(), `amazon:${m}`);
    return c.json({ ok: true, month: m, on: today() });
  });
