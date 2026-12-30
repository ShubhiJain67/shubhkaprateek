// The one-time copy, on a real export of the old database (LEGACY_SQL=…/legacy.sql). Skipped when there's no export.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { start } from "./harness.mjs";

const SQL = process.env.LEGACY_SQL || ".wrangler/legacy.sql";
let t;
before(async () => { if (existsSync(SQL)) t = await start({ legacySql: SQL }); });
after(async () => { await t?.mf.dispose(); });

test("copies everything from the old database", { skip: !existsSync(SQL) }, async () => {
  const dry = await t.api("POST", "/migrate-legacy?dry=1"); assert.equal(dry.status, 200, dry.text);
  const r = await t.api("POST", "/migrate-legacy"); assert.equal(r.status, 200, r.text);
  console.log(JSON.stringify(r.json.report, null, 1)); console.log(r.json.notes.join("\n"));
  const again = await t.api("POST", "/migrate-legacy"); assert.equal(again.status, 200, "re-runnable");
  const n = async q => (await t.db.prepare(q).first()).n;
  assert.equal(await n("SELECT COUNT(*) n FROM deals"), r.json.report.deals);
  assert.ok(await n("SELECT COUNT(*) n FROM concepts") >= 67);
  assert.equal(await n("SELECT COUNT(*) n FROM concepts c WHERE status = 'posted' AND NOT EXISTS (SELECT 1 FROM reels r WHERE r.concept_id = c.id)"), r.json.notes.filter(x => /no link was saved|a duplicate\?/.test(x)).length + (r.json.report["concepts (ticked done, no link)"] || 0));
  const site = await t.call("GET", "/public/site"); assert.equal(site.status, 200);
  console.log("website:", site.json.products.length, "products ·", site.json.reels.length, "reels ·", site.json.categories.length, "top categories ·", site.json.brands.length, "brands with link/code");
  const kit = await t.call("GET", "/public/mediakit"); assert.equal(kit.status, 200);
  console.log("media kit:", kit.json.collabs.length, "collab reels ·", kit.json.brands.length, "brands ·", kit.json.current.map(b => b.name).join(", "), "· packages", kit.json.packages.length, kit.json.privatePackages.length, kit.json.ugcPackages.length);
  const deals = (await t.api("GET", "/views/deals")).json;
  for (const d of deals.filter(d => !["closed", "declined"].includes(d.status)))
    console.log(`  #${d.id} ${d.brand} · ${d.status} → ${d.stage.label}${d.stage.detail ? " (" + d.stage.detail + ")" : ""} · owed ${JSON.stringify(d.stage.owed)}${d.stage.late ? " · LATE" : ""}`);
  const money = (await t.api("GET", "/views/earnings")).json;
  console.log("money: received ₹" + money.received + " · pending ₹" + money.pending, JSON.stringify(money.by_source));
  const today = (await t.api("GET", "/views/today")); assert.equal(today.status, 200);
  for (const id of [deals[0].id]) assert.equal((await t.api("GET", `/views/deals/${id}`)).status, 200);
});
