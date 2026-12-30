// Terms links: a private page the brand opens and signs. One active link per deal; a new one expires the old.
import { z } from "zod";
import { router } from "../app.ts";
import { Db, now } from "../lib/db.ts";
import { AppError, body, idParam, notFound, zText } from "../lib/http.ts";
import { logEvent } from "../lib/core.ts";
import { getDeal } from "./deals.ts";
import { getSetting } from "./content.ts";

const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, "0")).join("");
const TYPE_WORD: Record<string, string> = { collab: "Collaboration", ugc: "UGC", pr: "PR", campaign: "Campaign", shoutout: "Shoutout" };
const rupees = (n: number | null) => (n ? `₹${n.toLocaleString("en-IN")}` : "");

/** {{brand}} {{project}} {{fee}} {{payment}} {{deal_type}} {{email}} {{deliverables}} */
export async function fillTerms(db: Db, dealId: number, text: string) {
  const d = await getDeal(db, dealId), b = await db.first<{ name: string }>("SELECT name FROM brands WHERE id = ?", d.brand_id);
  const dl = await db.all<{ kind: string; qty: number; label: string | null }>("SELECT kind, qty, label FROM deal_deliverables WHERE deal_id = ?", dealId);
  const vals: Record<string, string> = { brand: b?.name || "", project: d.package || TYPE_WORD[d.type], fee: rupees(d.fee), fees: rupees(d.fee), payment: d.fee ? "Paid" : "Barter",
    deal_type: TYPE_WORD[d.type], email: d.email || "", deliverables: dl.map(x => `• ${x.qty} × ${x.label || x.kind}`).join("\n") };
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => vals[k.toLowerCase()] ?? m);
}

export const agreements = router()
  .get("/deal/:id", async c => c.json(await c.var.db.all("SELECT id, token, active, signed_name, signed_at, signed_ip, created_at FROM agreements WHERE deal_id = ? ORDER BY id DESC", idParam(c))))
  .post("/deal/:id", async c => {   // {terms?} — default is the template filled from the deal
    const id = idParam(c), v = await body(c, z.object({ terms: zText(20000).optional() })), db = c.var.db; await getDeal(db, id);
    const terms = v.terms?.trim() || await fillTerms(db, id, await getSetting(db, "terms_template", ""));
    if (!terms.trim()) throw new AppError("Write the terms (or save a template in Settings) first");
    const token = crypto.randomUUID().replace(/-/g, "");
    const snap = await db.first("SELECT d.*, b.name AS brand FROM deals d JOIN brands b ON b.id = d.brand_id WHERE d.id = ?", id);
    await db.batch([db.stmt("UPDATE agreements SET active = 0 WHERE deal_id = ?", id),
      db.stmt("INSERT INTO agreements (deal_id, token_hash, token, terms, snapshot, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)", id, await sha(token), token, terms, JSON.stringify(snap), now())]);
    await logEvent(db, { on: { type: "deal", id }, text: "📝 Terms link created" });
    return c.json({ token, url: `${c.env.SITE_URL || "https://shubhkaprateek.com"}/terms?t=${token}` }, 201);
  });

// public: the brand opens + signs
export const termsPublic = router()
  .get("/:token", async c => {
    const a = await c.var.db.first<any>("SELECT a.*, b.name AS brand FROM agreements a JOIN deals d ON d.id = a.deal_id JOIN brands b ON b.id = d.brand_id WHERE a.token_hash = ?", await sha(c.req.param("token")));
    if (!a || (!a.active && !a.signed_at)) throw notFound("Terms");
    const d = await c.var.db.first<any>("SELECT type, package, fee FROM deals WHERE id = ?", a.deal_id);
    return c.json({ brand: a.brand, project: d?.package || TYPE_WORD[d?.type] || "", deal_type: TYPE_WORD[d?.type] || "", fee: rupees(d?.fee ?? null), payment: d?.fee ? "Paid" : "Barter",
      terms: a.terms, created_at: a.created_at, signed: a.signed_at ? { name: a.signed_name, at: a.signed_at } : null });
  })
  .post("/:token/sign", async c => {
    const v = await body(c, z.object({ name: z.string().trim().min(2).max(80), agree: z.literal(true) })), db = c.var.db;
    const a = await db.first<any>("SELECT a.*, b.name AS brand FROM agreements a JOIN deals d ON d.id = a.deal_id JOIN brands b ON b.id = d.brand_id WHERE a.token_hash = ?", await sha(c.req.param("token")));
    if (!a || !a.active) throw notFound("Terms"); if (a.signed_at) throw new AppError("Already signed", 409);
    const at = now();
    await db.update("agreements", a.id, { signed_name: v.name, signed_at: at, signed_ip: c.req.header("CF-Connecting-IP") || "", signed_ua: (c.req.header("User-Agent") || "").slice(0, 300) });
    await logEvent(db, { on: { type: "deal", id: a.deal_id }, at, kind: "status", text: `✍️ Terms signed by ${v.name}` });
    return c.json({ signed: { name: v.name, at } });
  });
