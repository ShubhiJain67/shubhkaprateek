// Concepts: one piece of content from idea to posted. The only way to change status is POST /:id/move.
import { z } from "zod";
import { router } from "../app.ts";
import { Db, now } from "../lib/db.ts";
import { AppError, body, idParam, notFound, opt, zDay, zMoment, zText } from "../lib/http.ts";
import { bustPublic, logEvent, type Ref } from "../lib/core.ts";
import { CONCEPT_LABEL, CONCEPT_STATUSES, checkMove, nextMoves, stepsFor, type ConceptStatus, type ContentKind, type FlowContext } from "../domain/concept-flow.ts";
import { upsertReel } from "./reels.ts";
import { postedAtFromUrl } from "../lib/scrape.ts";

export interface ConceptRow {
  id: number; deal_id: number | null; account: string; kind: ContentKind; title: string; idea: string | null; tag: string | null; inspiration_url: string | null;
  script: string | null; notes: string | null; status: ConceptStatus; shoot_on: string | null; post_on: string | null; position: number; created_at: string; updated_at: string;
}

export async function getConcept(db: Db, id: number) { const r = await db.first<ConceptRow>("SELECT * FROM concepts WHERE id = ?", id); if (!r) throw notFound("Concept"); return r; }
export async function flowOf(db: Db, c: Pick<ConceptRow, "kind" | "deal_id">): Promise<FlowContext> {
  const d = c.deal_id ? await db.first<{ requires_approval: number }>("SELECT requires_approval FROM deals WHERE id = ?", c.deal_id) : null;
  return { kind: c.kind, needsApproval: !!d?.requires_approval };
}
/** concept + its products, trial reels, posted reel, allowed moves */
export async function conceptFull(db: Db, c: ConceptRow) {
  const flow = await flowOf(db, c);
  const [pids, trials, reel] = await Promise.all([
    db.all<{ product_id: number }>("SELECT product_id FROM concept_products WHERE concept_id = ?", c.id),
    db.all("SELECT id, url, day, note FROM trial_reels WHERE concept_id = ? ORDER BY day, id", c.id),
    db.first<{ id: number; url: string; posted_at: string; cover: string | null }>("SELECT id, url, posted_at, cover FROM reels WHERE concept_id = ?", c.id),
  ]);
  return { ...c, product_ids: pids.map(p => p.product_id), trials, reel, steps: stepsFor(flow), moves: nextMoves(c.status, flow), needs_approval: flow.needsApproval };
}
const refs = (c: Pick<ConceptRow, "id" | "deal_id">): { on: Ref; also: Ref | null } => ({ on: { type: "concept", id: c.id }, also: c.deal_id ? { type: "deal", id: c.deal_id } : null });
/** "Perfora · Reel 2" → "Reel 2" on the deal's history; own ideas keep their title */
const shortTitle = (c: Pick<ConceptRow, "title" | "deal_id">) => (c.deal_id ? c.title.replace(/^.*? · /, "") : c.title).slice(0, 60);

const ConceptIn = z.object({
  deal_id: opt(z.number().int()), account: zText(40).optional(), kind: z.enum(["reel", "post", "story"]).optional(), title: zText(200).min(1),
  idea: opt(zText(4000)), tag: opt(zText(40)), inspiration_url: opt(zText(1000)), script: opt(zText(20000)), notes: opt(zText(4000)),
  shoot_on: opt(zDay), post_on: opt(zDay), position: z.number().int().optional(),
  product_ids: z.array(z.number().int()).max(40).optional(),
  trials: z.array(z.object({ url: opt(zText(1000)), day: opt(zDay), note: opt(zText(300)) })).max(30).optional(),
});

async function saveRelations(db: Db, id: number, v: Partial<z.infer<typeof ConceptIn>>) {
  const st = [];
  if (v.product_ids) st.push(db.stmt("DELETE FROM concept_products WHERE concept_id = ?", id), ...[...new Set(v.product_ids)].map(p => db.stmt("INSERT INTO concept_products (concept_id, product_id) VALUES (?, ?)", id, p)));
  if (v.trials) st.push(db.stmt("DELETE FROM trial_reels WHERE concept_id = ?", id), ...v.trials.filter(t => t.url || t.note).map(t => db.stmt("INSERT INTO trial_reels (concept_id, url, day, note) VALUES (?, ?, ?, ?)", id, t.url ?? null, t.day ?? null, t.note ?? null)));
  await db.batch(st);
}
const cols = ({ product_ids, trials, ...v }: Partial<z.infer<typeof ConceptIn>>) => v;

export const concepts = router()
  .get("/", async c => c.json(await c.var.db.all<ConceptRow>("SELECT * FROM concepts ORDER BY updated_at DESC")))
  .get("/:id", async c => { const db = c.var.db; return c.json(await conceptFull(db, await getConcept(db, idParam(c)))); })
  .post("/", async c => {
    const v = await body(c, ConceptIn), db = c.var.db;
    if (v.deal_id && !(await db.first("SELECT 1 FROM deals WHERE id = ?", v.deal_id))) throw notFound("Deal");
    const pos = v.deal_id ? ((await db.first<{ p: number }>("SELECT COALESCE(MAX(position), -1) + 1 AS p FROM concepts WHERE deal_id = ?", v.deal_id))?.p ?? 0) : 0;
    const id = await db.insert("concepts", { position: pos, ...cols(v), status: "idea", created_at: now(), updated_at: now() });
    await saveRelations(db, id, v);
    const row = await getConcept(db, id); await logEvent(db, { ...refs(row), text: v.deal_id ? `➕ ${shortTitle(row)} added` : "➕ Added" });
    await bustPublic(c.env); return c.json(await conceptFull(db, row), 201);
  })
  .patch("/:id", async c => {
    const id = idParam(c), v = await body(c, ConceptIn.partial()), db = c.var.db, before = await getConcept(db, id);
    if (before.status === "posted" && v.kind && v.kind !== before.kind) throw new AppError("It's posted — its kind can't change", 409);
    await db.update("concepts", id, { ...cols(v), updated_at: now() }); await saveRelations(db, id, v);
    if (before.status === "posted" && v.product_ids) { const r = await db.first<{ id: number }>("SELECT id FROM reels WHERE concept_id = ?", id);
      if (r) { await db.run("DELETE FROM reel_products WHERE reel_id = ?", r.id); for (const [i, p] of v.product_ids.entries()) await db.run("INSERT OR IGNORE INTO reel_products (reel_id, product_id, position) VALUES (?, ?, ?)", r.id, p, i); } }
    if (v.product_ids || v.kind) await bustPublic(c.env);
    return c.json(await conceptFull(db, await getConcept(db, id)));
  })
  .post("/:id/move", async c => {
    const id = idParam(c), v = await body(c, z.object({ to: z.enum(CONCEPT_STATUSES), url: opt(z.string().trim().max(1000)), at: opt(zMoment) })), db = c.var.db;
    const cpt = await getConcept(db, id), flow = await flowOf(db, cpt);
    const err = checkMove(cpt.status, v.to, flow, v.url); if (err) throw new AppError(err, 409);
    if (v.to === "posted") {
      const at = v.at ?? postedAtFromUrl(v.url) ?? now(), pids = (await db.all<{ product_id: number }>("SELECT product_id FROM concept_products WHERE concept_id = ?", id)).map(p => p.product_id);
      const clash = await db.first<{ concept_id: number | null }>("SELECT concept_id FROM reels WHERE url = ? OR (ig_code IS NOT NULL AND ig_code = (SELECT ig_code FROM reels WHERE url = ?))", v.url, v.url);
      if (clash?.concept_id && clash.concept_id !== id) throw new AppError("That link is already on another concept", 409);
      await upsertReel(db, { kind: cpt.kind, url: v.url!, concept_id: id, product_ids: pids, posted_at: at, title: cpt.deal_id ? null : cpt.title });
      await db.update("concepts", id, { status: "posted", post_on: at.slice(0, 10), updated_at: now() });
      await logEvent(db, { ...refs(cpt), kind: "status", at, text: `${cpt.deal_id ? shortTitle(cpt) + " → " : ""}🚀 Posted · ${v.url}` });
      await bustPublic(c.env);
    } else {
      await db.update("concepts", id, { status: v.to, updated_at: now() });
      await logEvent(db, { ...refs(cpt), kind: "status", text: `${cpt.deal_id ? shortTitle(cpt) + " → " : "→ "}${CONCEPT_LABEL[v.to]}` });
      if (cpt.status === "dropped" || v.to === "dropped") await bustPublic(c.env);   // its products may show / hide
    }
    return c.json(await conceptFull(db, await getConcept(db, id)));
  })
  .post("/:id/unpost", async c => {   // posted by mistake / wrong link: removes its reel, back to the step before posted
    const id = idParam(c), db = c.var.db, cpt = await getConcept(db, id);
    if (cpt.status !== "posted") throw new AppError("It isn't posted", 409);
    const steps = stepsFor(await flowOf(db, cpt)), back = steps[steps.length - 2];
    await db.run("DELETE FROM reels WHERE concept_id = ?", id);
    await db.update("concepts", id, { status: back, updated_at: now() });
    await logEvent(db, { ...refs(cpt), kind: "status", text: `${cpt.deal_id ? shortTitle(cpt) + " → " : ""}↩ Not posted after all (${CONCEPT_LABEL[back]})` });
    await bustPublic(c.env); return c.json(await conceptFull(db, await getConcept(db, id)));
  })
  .delete("/:id", async c => {
    const id = idParam(c), db = c.var.db, cpt = await getConcept(db, id);
    if (cpt.status === "posted") throw new AppError("It's posted — unpost it first", 409);
    await db.run("DELETE FROM events WHERE entity_type = 'concept' AND entity_id = ?", id);
    await db.run("DELETE FROM concepts WHERE id = ?", id); await bustPublic(c.env); return c.json({ ok: true });
  });

