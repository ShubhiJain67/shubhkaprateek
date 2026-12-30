// End-to-end: the real worker, a real local database. Covers every entity's main flow + the views + public endpoints.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { start } from "./harness.mjs";

let t;
before(async () => { t = await start(); });
after(async () => { await t?.mf.dispose(); });
const ok = (r, code = 200) => { assert.equal(r.status, code, `${r.status}: ${r.text.slice(0, 300)}`); return r.json; };

test("login is required", async () => {
  assert.equal((await t.call("GET", "/api/v1/ping", undefined, { "X-Passcode": "nope" })).status, 401);
  ok(await t.api("GET", "/ping"));
});

let catTree;
test("categories: save tree, reorder, reject duplicates", async () => {
  catTree = ok(await t.api("PUT", "/categories", [
    { id: "toys", name: "Toys", emoji: "🧸", keywords: ["toy"], sub: [{ id: "lego", name: "Building sets", keywords: ["lego", "build"] }] },
    { id: "marvel", name: "Marvel", theme: true, keywords: ["iron man", "marvel"] }]));
  assert.equal(catTree[0].sub[0].id, "lego");
  assert.equal((await t.api("PUT", "/categories", [{ id: "a", name: "A" }, { id: "a", name: "B" }])).status, 400);
});

let productId, brandId;
test("products: create with brand + categories; brand made on the fly", async () => {
  const p = ok(await t.api("POST", "/products", { name: "Hogwarts Castle Build", brand: "Legend of Toys", links: [{ url: "https://lottoys.in/p/1", image: "https://x/y.jpg" }], categories: ["lego"] }), 201);
  productId = p.id; brandId = p.brand_id; assert.equal(p.brand, "Legend of Toys"); assert.deepEqual(p.categories, ["lego"]);
  assert.equal((await t.api("POST", "/products", { name: "x", links: [{ url: "https://a.b" }], categories: ["nope"] })).status, 400);
  const again = ok(await t.api("POST", "/products", { name: "Another", brand: "legend of toys", links: [{ url: "https://a.b/2" }] }), 201);
  assert.equal(again.brand_id, brandId, "same brand, any case");
});

test("brands: patch, coupon shows on the site, logo upload", async () => {
  ok(await t.api("PATCH", `/brands/${brandId}`, { coupon_code: "skp 10", coupon_offer: "10% off", go_code: "lot", instagram: "@legendoftoys" }));
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const { logo } = ok(await t.api("POST", `/brands/${brandId}/logo`, { data: png }));
  assert.match(logo, /^\/media\/logo-/);
  const m = await t.call("GET", logo); assert.equal(m.status, 200); assert.equal(m.headers.get("content-type"), "image/png");
  const site = ok(await t.call("GET", "/public/site"));
  const p = site.products.find(x => x.id === productId); assert.deepEqual(p.coupon, { code: "SKP10", offer: "10% off" });
  assert.deepEqual(site.brands.find(b => b.name === "Legend of Toys"), { name: "Legend of Toys", go: "lot", coupon: { code: "SKP10", offer: "10% off" } });
});

let dealId;
test("deals: create → confirm makes owed concepts + fee earning", async () => {
  const d = ok(await t.api("POST", "/deals", { brand: "Legend of Toys", type: "collab", fee: 5000, post_by: "2027-01-10", payment_due: "2027-01-20",
    deliverables: [{ kind: "reel", qty: 2 }, { kind: "story", qty: 1 }, { kind: "other", label: "Raw footage" }],
    items: [{ product_id: productId, name: "Castle", worth: 12000 }], contacts: [{ name: "Riya", phone: "+91 99" }] }), 201);
  dealId = d.id; assert.equal(d.status, "new");
  assert.equal((await t.api("POST", `/deals/${dealId}/move`, { to: "closed" })).status, 409, "can't close a new deal");
  ok(await t.api("POST", `/deals/${dealId}/move`, { to: "confirmed" }));
  const v = ok(await t.api("GET", `/views/deals/${dealId}`));
  assert.equal(v.concepts.length, 3); assert.deepEqual(v.concepts.map(c => c.kind).sort(), ["reel", "reel", "story"]);
  assert.equal(v.stage.stage, "waiting_product");
  const fee = v.earnings.find(e => e.source === "fee"); assert.equal(fee.amount, 5000); assert.equal(fee.status, "pending");
  ok(await t.api("POST", `/deals/${dealId}/sync-concepts`, {}));
  assert.equal(ok(await t.api("GET", `/views/deals/${dealId}`)).concepts.length, 3, "no duplicates");
});

test("product waiting on content is hidden from the website until posted", async () => {
  const site = ok(await t.call("GET", "/public/site"));
  assert.equal(site.products.some(p => p.id === productId), false);
});

test("product received → barter worth counts", async () => {
  ok(await t.api("POST", `/deals/${dealId}/product-received`, {}));
  const v = ok(await t.api("GET", `/views/deals/${dealId}`));
  assert.equal(v.stage.stage, "in_production"); assert.equal(v.stage.detail, "Planned");
  assert.equal(v.earnings.find(e => e.source === "product").amount, 12000);
});

test("concepts: approval flow, posting makes the reel + shows products", async () => {
  const v = ok(await t.api("GET", `/views/deals/${dealId}`)), reel1 = v.concepts.find(c => c.kind === "reel"), story = v.concepts.find(c => c.kind === "story");
  const mv = (id, to, url) => t.api("POST", `/concepts/${id}/move`, { to, url });
  ok(await mv(reel1.id, "shot"));
  assert.equal((await mv(reel1.id, "posted", "https://www.instagram.com/reel/DhhkcnaSCCv/")).status, 409, "approval can't be skipped");
  ok(await mv(reel1.id, "in_review")); ok(await mv(reel1.id, "approved"));
  assert.equal((await mv(reel1.id, "posted", "")).status, 409, "needs a link");
  const posted = ok(await mv(reel1.id, "posted", "https://www.instagram.com/reel/DhhkcnaSCCv/?igsh=abc"));
  assert.equal(posted.status, "posted"); assert.equal(posted.reel.url, "https://www.instagram.com/reel/DhhkcnaSCCv/");
  const site = ok(await t.call("GET", "/public/site"));
  assert.equal(site.products.some(p => p.id === productId), true, "product live with its reel");
  assert.ok(site.reels.some(r => r.code === "DhhkcnaSCCv" && r.products.includes(productId)));
  // story: planned → posted directly with a story link
  assert.equal((await mv(story.id, "posted", "https://www.instagram.com/reel/AAAAAAA/")).status, 409, "a story needs a story link");
  ok(await mv(story.id, "posted", "https://www.instagram.com/stories/shubhkaprateek/4052596671694547236"));
  // the deal's history shows its concepts' lines
  const h = ok(await t.api("GET", `/views/deals/${dealId}`)).history.map(e => e.text);
  assert.ok(h.some(x => /Reel 1 → 🚀 Posted/.test(x))); assert.ok(h.some(x => /Story 1 → 🚀 Posted/.test(x)));
});

test("deal: delivered only when everything owed is posted; close needs payment", async () => {
  let v = ok(await t.api("GET", `/views/deals/${dealId}`));
  assert.equal(v.stage.stage, "in_production"); assert.deepEqual(v.stage.owed.reel, { owed: 2, posted: 1 });
  const reel2 = v.concepts.find(c => c.kind === "reel" && c.status !== "posted");
  for (const s of ["shot", "in_review", "approved"]) ok(await t.api("POST", `/concepts/${reel2.id}/move`, { to: s }));
  ok(await t.api("POST", `/concepts/${reel2.id}/move`, { to: "posted", url: "https://www.instagram.com/reel/DfHN_zDSN5X/" }));
  v = ok(await t.api("GET", `/views/deals/${dealId}`)); assert.equal(v.stage.stage, "payment_due");
  assert.equal((await t.api("POST", `/deals/${dealId}/move`, { to: "closed" })).status, 409);
  const fee = v.earnings.find(e => e.source === "fee");
  ok(await t.api("POST", `/earnings/${fee.id}/receive`, { ref: "UPI123" }));
  ok(await t.api("POST", `/deals/${dealId}/move`, { to: "closed" }));
  const kit = ok(await t.call("GET", "/public/mediakit"));
  assert.ok(kit.brands.some(b => b.name === "Legend of Toys")); assert.equal(kit.collabs.length, 2);
});

test("part payments: pay in two parts, change the fee, undo a part", async () => {
  const d = ok(await t.api("POST", "/deals", { brand: "Part Pay Co", fee: 10000, deliverables: [{ kind: "post", qty: 1 }], needs_product: false }), 201);
  ok(await t.api("POST", `/deals/${d.id}/move`, { to: "confirmed" }));
  const fee = () => t.api("GET", `/earnings?deal_id=${d.id}`).then(r => r.json.filter(e => e.source === "fee" && e.status !== "cancelled"));
  let f = await fee(); const pend = f.find(e => e.status === "pending");
  ok(await t.api("POST", `/earnings/${pend.id}/receive`, { amount: 4000, ref: "UPI-A" }));
  f = await fee(); assert.deepEqual(f.map(e => [e.status, e.amount]).sort(), [["pending", 6000], ["received", 4000]]);
  assert.equal((await t.api("POST", `/earnings/${pend.id}/receive`, { amount: 9000 })).status, 400, "more than due");
  ok(await t.api("PATCH", `/deals/${d.id}`, { fee: 12000 }));
  f = await fee(); assert.equal(f.find(e => e.status === "pending").amount, 8000, "balance follows the new fee");
  const part = f.find(e => e.status === "received"); ok(await t.api("POST", `/earnings/${part.id}/unreceive`, {}));
  f = await fee(); assert.deepEqual(f.map(e => [e.status, e.amount]), [["pending", 12000]]);
  ok(await t.api("POST", `/earnings/${f[0].id}/receive`, { amount: 12000 }));
  const v = ok(await t.api("GET", `/views/deals/${d.id}`)); assert.ok(v.history.some(h => /Payment received · ₹12,000/.test(h.text)));
});

test("posting onto an existing reel keeps its products + title", async () => {
  const p = ok(await t.api("POST", "/products", { name: "Keep me", links: [{ url: "https://x.y/k" }] }), 201);
  const r = ok(await t.api("POST", "/reels/from-url", { url: "https://www.instagram.com/reel/DKEEPME1234/", product_ids: [p.id] }), 201);
  ok(await t.api("PATCH", `/reels/${r.id}`, { title: "Instagram caption" }));
  const c = ok(await t.api("POST", "/concepts", { title: "my idea text" }), 201);
  ok(await t.api("POST", `/concepts/${c.id}/move`, { to: "posted", url: "https://www.instagram.com/reel/DKEEPME1234/" }));
  const after = ok(await t.api("GET", `/reels/${r.id}`)); assert.deepEqual(after.product_ids, [p.id]); assert.equal(after.title, "Instagram caption"); assert.equal(after.concept_id, c.id);
});

test("agencies + POCs: a deal has ≤1 agency, any POCs from its brand or agency; agency pays → earnings show the agency", async () => {
  const ag = ok(await t.api("POST", "/agencies", { name: "Buzz Media", website: "https://buzz.example" }), 201);
  assert.equal((await t.api("POST", "/agencies", { name: "buzz media" })).status, 409, "names are unique, any case");
  const aPoc = ok(await t.api("POST", "/pocs", { agency_id: ag.id, name: "Kabir", role: "Account manager", phone: "+91 98", instagram: "https://www.instagram.com/kabir.buzz/?hl=en" }), 201);
  assert.equal(aPoc.instagram, "@kabir.buzz");
  assert.equal((await t.api("POST", "/pocs", { name: "Nobody" })).status, 400, "needs a brand or an agency");
  const d = ok(await t.api("POST", "/deals", { brand: "Agency Brand Co", fee: 8000, agency_id: ag.id, paid_by: "agency", agency_cut: 2000,
    contacts: [{ name: "Meera", role: "Brand manager", phone: "+91 97" }], deliverables: [{ kind: "reel", qty: 1 }] }), 201);
  let v = ok(await t.api("GET", `/views/deals/${d.id}`));
  assert.equal(v.agency.name, "Buzz Media"); assert.deepEqual(v.pocs.map(p => p.name), ["Meera"], "new contact became a brand POC on the deal");
  assert.deepEqual(v.poc_options.map(p => p.name).sort(), ["Kabir", "Meera"]);
  ok(await t.api("PATCH", `/deals/${d.id}`, { poc_ids: [v.pocs[0].id, aPoc.id] }));
  v = ok(await t.api("GET", `/views/deals/${d.id}`)); assert.equal(v.pocs.length, 2);
  const other = ok(await t.api("POST", "/pocs", { brand_id: ok(await t.api("GET", "/views/deals/" + dealId)).deal.brand_id, name: "Someone else" }), 201);
  assert.equal((await t.api("PATCH", `/deals/${d.id}`, { poc_ids: [other.id] })).status, 400, "another brand's POC can't be on this deal");
  ok(await t.api("POST", `/deals/${d.id}/move`, { to: "confirmed" }));
  const fee = ok(await t.api("GET", `/views/deals/${d.id}`)).earnings.find(e => e.source === "fee"); assert.equal(fee.agency_id, ag.id, "agency pays");
  const av = ok(await t.api("GET", `/views/agencies/${ag.id}`));
  assert.equal(av.deals.length, 1); assert.equal(av.deals[0].agency, "Buzz Media"); assert.equal(av.cuts.total, 2000); assert.equal(av.pocs[0].name, "Kabir");
  assert.equal((await t.api("DELETE", `/agencies/${ag.id}`)).status, 409, "can't delete an agency with deals");
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  const lg = ok(await t.api("POST", `/agencies/${ag.id}/logo`, { data: png })); assert.match(lg.logo, /^\/media\//);
  assert.equal(ok(await t.api("GET", "/agencies")).find(a => a.id === ag.id).logo, lg.logo);
  // taking the agency off: paid by brand again, the agency's POC leaves the deal
  ok(await t.api("PATCH", `/deals/${d.id}`, { agency_id: null }));
  v = ok(await t.api("GET", `/views/deals/${d.id}`));
  assert.equal(v.deal.paid_by, "brand"); assert.deepEqual(v.pocs.map(p => p.name), ["Meera"]); assert.equal(v.earnings.find(e => e.source === "fee").agency_id, null);
});

test("posting with no date takes the date from the link; correcting a reel's time moves its post date + history line", async () => {
  const c = ok(await t.api("POST", "/concepts", { title: "Dated reel", kind: "reel" }), 201);
  for (const to of ["planned", "to_shoot", "shot"]) ok(await t.api("POST", `/concepts/${c.id}/move`, { to }));
  ok(await t.api("POST", `/concepts/${c.id}/move`, { to: "posted", url: "https://www.instagram.com/reel/DhCqPRjSbGN/" }));
  let v = ok(await t.api("GET", `/views/concepts/${c.id}`)); assert.equal(v.concept.post_on, "2026-12-17"); assert.match(v.concept.reel.posted_at, /^2026-12-17/);
  ok(await t.api("PATCH", `/reels/${v.concept.reel.id}`, { posted_at: "2026-12-01T10:00:00.000Z" }));
  v = ok(await t.api("GET", `/views/concepts/${c.id}`)); assert.equal(v.concept.post_on, "2026-12-01");
  assert.equal(v.history.find(h => /Posted/.test(h.text)).at, "2026-12-01T10:00:00.000Z");
});

test("invoices: draft from a deal → issue gives the next number in the financial year → frozen; paid follows the fee", async () => {
  assert.equal((await t.api("PUT", "/settings/invoice_profile", { name: "Shubhi Jain", prefix: "SKP" })).status, 200);
  const d = ok(await t.api("POST", "/deals", { brand: "Invoice Co", fee: 10000, payment_due: "2099-01-31", deliverables: [{ kind: "reel", qty: 2 }, { kind: "story", qty: 1 }] }), 201);
  ok(await t.api("POST", `/deals/${d.id}/move`, { to: "confirmed" }));
  let inv = ok(await t.api("POST", `/invoices/from-deal/${d.id}`), 201);
  // a draft first, with what's missing listed; issuing is refused until the required parts are there
  assert.deepEqual(inv.missing.filter(m => m.required).map(m => m.where).sort(), ["me", "me", "me"], "PAN, address, how to pay");
  assert.ok(inv.missing.some(m => !m.required && /billing address/.test(m.what)));
  const r = await t.api("POST", `/invoices/${inv.id}/issue`); assert.equal(r.status, 409); assert.match(r.json.error, /PAN/);
  ok(await t.api("PUT", "/settings/invoice_profile", { name: "Shubhi Jain", prefix: "SKP", pan: "TESTPAN", address: "Gurgaon", upi: "x@upi" }));
  // brand billing details show up on the draft
  ok(await t.api("PATCH", `/brands/${inv.brand_id}`, { name: "Invoice Co", legal_name: "Invoice Co Pvt Ltd", address: "Mumbai 400001", billing_email: "accounts@invoice.co" }));
  inv = ok(await t.api("GET", `/invoices/${inv.id}`));
  assert.equal(inv.bill_to_name, "Invoice Co Pvt Ltd"); assert.equal(inv.bill_to_address, "Mumbai 400001"); assert.deepEqual(inv.missing.map(m => m.what), ["Your email or phone"]);
  assert.equal(inv.status, "draft"); assert.equal(inv.bill_to_name, "Invoice Co Pvt Ltd"); assert.equal(inv.subtotal, 10000); assert.match(inv.lines[0].description, /2 reels \+ 1 story/);
  assert.equal(inv.number, null, "drafts have no number");
  ok(await t.api("PATCH", `/invoices/${inv.id}`, { issue_date: "2026-12-30", tds_pct: 10, lines: [{ description: "Collab", qty: 1, rate: 10000 }] }));
  const a = ok(await t.api("POST", `/invoices/${inv.id}/issue`));
  assert.equal(a.number, "SKP/26-27/001"); assert.equal(a.payable, 9000); assert.equal(a.state, "issued"); assert.equal(a.issuer.name, "Shubhi Jain");
  assert.equal((await t.api("PATCH", `/invoices/${inv.id}`, { notes: "x" })).status, 409, "issued = frozen");
  const b = ok(await t.api("POST", `/invoices/${inv.id}/copy`), 201); ok(await t.api("PATCH", `/invoices/${b.id}`, { issue_date: "2027-03-31" }));
  assert.equal(ok(await t.api("POST", `/invoices/${b.id}/issue`)).number, "SKP/26-27/002");
  const c3 = ok(await t.api("POST", `/invoices/${inv.id}/copy`), 201); ok(await t.api("PATCH", `/invoices/${c3.id}`, { issue_date: "2027-04-01" }));
  assert.equal(ok(await t.api("POST", `/invoices/${c3.id}/issue`)).number, "SKP/27-28/001", "new financial year starts at 001");
  ok(await t.api("POST", `/invoices/${b.id}/cancel`, { reason: "test" })); ok(await t.api("POST", `/invoices/${c3.id}/cancel`, {}));
  // the brand pays 9,000 (TDS kept back) → paid
  const fee = ok(await t.api("GET", `/views/deals/${d.id}`)).earnings.find(e => e.source === "fee");
  ok(await t.api("POST", `/earnings/${fee.id}/receive`, { at: new Date().toISOString(), amount: 9000, ref: "UTR1" }));
  const pub = ok(await t.call("GET", `/public/invoice/${a.token}`));
  assert.equal(pub.status, "paid"); assert.equal(pub.payable, 9000); assert.equal(pub.issuer.pan, "TESTPAN"); assert.equal(pub.bill_to.name, "Invoice Co Pvt Ltd"); assert.equal(pub.bill_to.address, "Mumbai 400001");
  assert.equal((await t.call("GET", `/public/invoice/nope`)).status, 404);
  assert.equal(ok(await t.api("GET", `/views/deals/${d.id}`)).invoices.length, 3);
});

test("content files for the brand: a Drive link, or sent another way, or not needed", async () => {
  const d = ok(await t.api("POST", "/deals", { brand: "Handover Co" }), 201);
  assert.equal((await t.api("PATCH", `/deals/${d.id}`, { handover_via: "drive" })).status, 400, "Drive needs its link");
  ok(await t.api("PATCH", `/deals/${d.id}`, { handover_via: "drive", handover_url: "https://drive.google.com/drive/folders/abc", handover_at: "2026-12-30" }));
  const v = ok(await t.api("GET", `/views/deals/${d.id}`)); assert.equal(v.deal.handover_via, "drive"); assert.ok(v.history.some(h => /Google Drive/.test(h.text)));
  ok(await t.api("PATCH", `/deals/${d.id}`, { handover_via: "whatsapp", handover_url: null }));
  assert.equal(ok(await t.api("GET", `/deals/${d.id}`)).handover_url, null);
});

test("leads: the inbox job creates agency + POC + deal + history; followed up hides it until they write again", async () => {
  const item = { thread_key: "t-1", name: "Riya Sharma", handle: "@withriya.sharma", folder: "primary", kind: "paid", priority: 5, summary: "boAt Harry Potter range, 20s reel, ₹3,000–3,500",
    their_at: "2026-12-25T01:48:00.000Z", their_text: "Reaching out for a small collaboration with boAt…",
    agency: { name: "Lead Media Co", poc: { name: "Riya Sharma", phone: "7011132701", instagram: "withriya.sharma" } }, brand: { name: "Lead Brand X" },
    brief: { type: "shoutout", fee: 3500, deliverables: [{ kind: "reel", qty: 1 }] } };
  let r = ok(await t.api("POST", "/leads/ingest", { items: [item] })).results[0];
  assert.equal(r.status, "open"); assert.equal(r.needs_approval, true);
  assert.ok(!ok(await t.api("GET", "/agencies")).some(a => a.name === "Lead Media Co"), "nothing is created before you approve");
  const lead0 = ok(await t.api("GET", "/leads?status=open")).find(l => l.id === r.lead_id); assert.equal(lead0.proposal.agency.name, "Lead Media Co");
  ok(await t.api("PATCH", `/leads/${r.lead_id}/proposal`, { brief: { type: "shoutout", fee: 3000, deliverables: [{ kind: "reel", qty: 1 }] } }));
  assert.equal((await t.call("POST", `/api/v1/leads/${r.lead_id}/approve`, {}, { "X-Actor": "claude" })).status, 403, "only you approve");
  const ap = ok(await t.api("POST", `/leads/${r.lead_id}/approve`)); assert.ok(ap.made.agency && ap.made.brand && ap.made.deal, "approve makes agency, brand and deal");
  assert.equal((await t.api("POST", `/leads/${r.lead_id}/approve`)).status, 409);
  r = { ...r, deal: ap.made.deal };
  const deal = ok(await t.api("GET", `/views/deals/${r.deal}`)); assert.equal(deal.deal.agency_id > 0, true); assert.equal(deal.deal.fee, 3000, "your edit to the proposal was used"); assert.equal(deal.deal.type, "shoutout");
  let today = ok(await t.api("GET", "/views/today")); assert.ok(today.reply_first.some(l => l.id === r.lead_id));
  // the same thread again (no new message) creates nothing new
  const again = ok(await t.api("POST", "/leads/ingest", { items: [item] })).results[0]; assert.equal(again.new_message, false); assert.equal(again.needs_approval, false);
  ok(await t.api("POST", `/leads/${r.lead_id}/followed-up`));
  today = ok(await t.api("GET", "/views/today")); assert.ok(!today.reply_first.some(l => l.id === r.lead_id), "hidden after follow-up");
  // they write again → back on Today; our reply after it → off again
  ok(await t.api("POST", "/leads/ingest", { items: [{ ...item, their_at: new Date(Date.now() + 60e3).toISOString(), their_text: "Any update?" }] }));
  today = ok(await t.api("GET", "/views/today")); assert.ok(today.reply_first.some(l => l.id === r.lead_id), "back when they message");
  ok(await t.api("POST", "/leads/ingest", { items: [{ ...item, our_at: new Date(Date.now() + 120e3).toISOString() }] }));
  today = ok(await t.api("GET", "/views/today")); assert.ok(!today.reply_first.some(l => l.id === r.lead_id), "our reply counts as followed up");
  const lh = ok(await t.api("GET", `/leads/${r.lead_id}/history`)); assert.ok(lh.some(h => /We replied on Instagram/.test(h.text)) && lh.some(h => /Instagram DM/.test(h.text)), "their messages and our replies are logged");
  const ag = ok(await t.api("GET", `/views/agencies/${deal.deal.agency_id}`)); assert.ok(ag.history.some(h => /Instagram DM/.test(h.text))); assert.equal(ag.pocs[0].name, "Riya Sharma");
});

test("who made what: Claude's and the job's records are marked; they can't delete or merge", async () => {
  const claude = (m, p, b) => t.call(m, "/api/v1" + p, b, { "X-Actor": "claude" });
  const a = ok(await claude("POST", "/agencies", { name: "Made By Claude Co" }), 201);
  const mine = ok(await t.api("POST", "/agencies", { name: "Made By Shubhi Co" }), 201);
  assert.equal(a.created_by, "claude"); assert.equal(mine.created_by, "you");
  assert.equal((await claude("DELETE", `/agencies/${mine.id}`)).status, 403, "Claude can't delete");
  assert.equal((await t.call("POST", "/api/v1/brands/1/merge", { into: 2 }, { "X-Actor": "job" })).status, 403, "the job can't merge");
  const act = ok(await t.api("GET", "/views/activity?by=claude"));
  assert.ok(act.made.some(x => x.kind === "agency" && x.label === "Made By Claude Co")); assert.ok(!act.made.some(x => x.label === "Made By Shubhi Co"));
  assert.ok(act.history.some(h => /Added/.test(h.label)), "its history line is Claude's too");
  ok(await t.api("DELETE", `/agencies/${mine.id}`));   // you still can
});

test("deliverables with their own charges become separate invoice lines", async () => {
  const d = ok(await t.api("POST", "/deals", { brand: "Priced Co", fee: 10000, deliverables: [{ kind: "reel", qty: 2, rate: 3000 }, { kind: "story", qty: 2, rate: 500 }, { kind: "other", label: "Usage rights (30 days)", rate: 2000 }] }), 201);
  const v = ok(await t.api("GET", `/views/deals/${d.id}`)); assert.equal(v.deliverables[0].rate, 3000);
  const inv = ok(await t.api("POST", `/invoices/from-deal/${d.id}`), 201);
  assert.deepEqual(inv.lines.map(l => [l.description, l.qty, l.rate]), [["Instagram reels for Priced Co", 2, 3000], ["Instagram stories for Priced Co", 2, 500], ["Usage rights (30 days)", 1, 2000], ["Instagram collaboration — rest of the agreed fee", 1, 1000]]);
  assert.equal(inv.subtotal, 10000, "lines add up to the agreed fee");
  const d2 = ok(await t.api("POST", "/deals", { brand: "Priced Co", fee: 12000, deliverables: [{ kind: "reel", qty: 1, rate: 8000 }] }), 201);
  const inv2 = ok(await t.api("POST", `/invoices/from-deal/${d2.id}`), 201);
  assert.equal(inv2.lines.length, 2, "the rest of the fee gets its own line"); assert.equal(inv2.subtotal, 12000);
});

test("a lead for a brand that already has a deal is linked straight away — nothing to approve", async () => {
  const r = ok(await t.api("POST", "/leads/ingest", { items: [{ thread_key: "t-existing", name: "Legend of Toys team", kind: "collab", priority: 4, summary: "Asking for an update", their_at: new Date().toISOString(), brand: { name: "legend of toys" } }] })).results[0];
  assert.equal(r.linked, true); assert.equal(r.needs_approval, false);
  const l = ok(await t.api("GET", "/leads")).find(x => x.id === r.lead_id); assert.ok(l.deal_id && l.brand_id && l.approved_at);
  const n = ok(await t.api("POST", "/leads/relink")); assert.equal(typeof n.linked, "number");
  ok(await t.api("PATCH", `/leads/${r.lead_id}`, { thread_key: "17846161824253428" }));
  assert.equal(ok(await t.api("GET", "/leads")).find(x => x.id === r.lead_id).thread_key, "17846161824253428", "chat id saved for the Open chat link");
});

test("can't post without a link, and a deal can't close with a posted piece missing its link", async () => {
  const d = ok(await t.api("POST", "/deals", { brand: "Link Check Co", deliverables: [{ kind: "story", qty: 1 }], needs_product: false }), 201);
  ok(await t.api("POST", `/deals/${d.id}/move`, { to: "confirmed" }));
  const st = ok(await t.api("GET", `/views/deals/${d.id}`)).concepts[0];
  assert.equal((await t.api("POST", `/concepts/${st.id}/move`, { to: "posted" })).status, 409, "no link");
  assert.equal((await t.api("POST", `/concepts/${st.id}/move`, { to: "posted", url: "https://example.com/x" })).status, 409, "not instagram");
  assert.equal((await t.api("PATCH", `/concepts/${st.id}`, { status: "posted" })).json.status, "planned", "status can't be set by an edit");
  // a legacy posted piece with no link (simulated straight in the database) blocks closing
  await t.db.prepare("UPDATE concepts SET status = 'posted' WHERE id = ?").bind(st.id).run();
  const r = await t.api("POST", `/deals/${d.id}/move`, { to: "closed" }); assert.equal(r.status, 409); assert.match(r.json.error, /Instagram link/);
});

test("unpost removes the reel and hides products again (if nothing else posted them)", async () => {
  const own = ok(await t.api("POST", "/concepts", { title: "Our own reel", product_ids: [] }), 201);
  assert.deepEqual(own.steps, ["idea", "planned", "to_shoot", "shot", "posted"]);
  ok(await t.api("POST", `/concepts/${own.id}/move`, { to: "posted", url: "https://www.instagram.com/reel/DfJSWTLSvaV/" }));
  const u = ok(await t.api("POST", `/concepts/${own.id}/unpost`, {}));
  assert.equal(u.status, "shot"); assert.equal(u.reel, null);
  assert.equal((await t.api("POST", `/concepts/${own.id}/move`, { to: "posted", url: "https://www.instagram.com/reel/DhhkcnaSCCv/" })).status, 409, "link used by another concept");
});

test("notes with files, on a concept, show on its deal", async () => {
  const v = ok(await t.api("GET", `/views/deals/${dealId}`)), c = v.concepts[0];
  const pdf = "data:application/pdf;base64,JVBERi0xLjQKJcfsj6IK";
  ok(await t.api("POST", "/events", { entity: `concept:${c.id}`, text: "Retake the hook", files: [pdf] }), 201);
  const h = ok(await t.api("GET", `/views/deals/${dealId}`)).history; const n = h.find(e => e.text === "Retake the hook");
  assert.equal(n.kind, "note"); assert.match(n.files[0], /\.pdf$/);
  ok(await t.api("DELETE", `/events/${n.id}`));
  const sys = h.find(e => e.kind !== "note"); assert.equal((await t.api("DELETE", `/events/${sys.id}`)).status, 409);
});

test("earnings: Amazon CSV import, re-import replaces, summary", async () => {
  const csv = `Fee-Earnings reports from 01-11-2026 to 30-11-2026\nCategory,Name,ASIN,Seller,Tracking ID,Date Shipped,Price(Rs.),Items Shipped,Returns,Revenue(Rs.),Ad Fees(Rs.),Device Type Group\n` +
    `Toys,"Minion Comforter, big",B0ABCDEFGH,Amazon,shubhkaprat01-21,05/11/2026,999,2,0,1998,79.92,Mobile\nToys,Minion Comforter,B0ABCDEFGH,Amazon,shubhkaprat01-21,20/11/2026,999,1,0,999,39.96,Mobile\n` +
    `Home,Lamp,B0ZZZZZZZZ,Amazon,shubhkaprat0b-21,07/11/2026,500,1,0,500,25,Desktop\n`;
  const pv = ok(await t.api("POST", "/earnings/import/amazon", { csv, preview: true })); assert.equal(pv.lines, 3); assert.equal(pv.total, 145);
  const r = ok(await t.api("POST", "/earnings/import/amazon", { csv })); assert.equal(r.lines, 2); assert.deepEqual(r.months, ["2026-11"]);
  ok(await t.api("POST", "/earnings/import/amazon", { csv }));
  const s = ok(await t.api("GET", "/views/earnings"));
  assert.equal(s.lines.filter(l => l.source === "amazon").length, 2, "re-import replaced, not doubled");
  assert.equal(s.by_source.find(x => x.key === "amazon").pending, 145);
  ok(await t.api("POST", "/earnings/amazon/2026-11/receive", {}));
  assert.equal(ok(await t.api("GET", "/views/earnings")).by_source.find(x => x.key === "amazon").received, 145);
  assert.equal((await t.api("POST", "/earnings/import/amazon", { csv: "a,b\n1,2\n3,4" })).status, 400);
});

test("views: today + calendar + concepts list", async () => {
  ok(await t.api("POST", "/concepts", { title: "Shoot me", shoot_on: "2026-01-01", post_on: "2026-01-02" }), 201);
  const today = ok(await t.api("GET", "/views/today")); assert.ok(today.overdue.some(c => c.title === "Shoot me"));
  const cal = ok(await t.api("GET", "/views/calendar?from=2026-01-01&to=2026-01-31")); assert.deepEqual(cal.items.map(i => i.type).sort(), ["post", "shoot"]);
  const list = ok(await t.api("GET", "/views/concepts?filter=all")); assert.ok(list.items.length >= 5);
  const one = ok(await t.api("GET", `/views/concepts/${list.items.find(c => c.deal_id).id}`)); assert.equal(one.deal.brand, "Legend of Toys");
  const b = ok(await t.api("GET", `/views/brands/${brandId}`)); assert.equal(b.deals.length, 1); assert.ok(b.reels.length >= 2);
});

test("public: enquiry form, tracked link + click counter, brand report, terms signing", async () => {
  ok(await t.call("POST", "/public/enquiry", { brand: "New Brand Co", email: "hi@new.co", message: "Love your page" }), 201);
  assert.equal((await t.call("POST", "/public/enquiry", { brand: "x", email: "bad" })).status, 422);
  const d = ok(await t.api("GET", "/views/deals?status=new")).find(x => x.brand === "New Brand Co"); assert.ok(d);
  const go = await t.call("GET", "/go/lot?from=bio", undefined, { "User-Agent": "Mozilla/5.0" });
  assert.equal(go.status, 302); assert.equal(go.headers.get("location"), "https://www.instagram.com/legendoftoys/");
  assert.equal((await t.call("POST", "/public/hit", { k: "buy", i: `p:${productId}`, f: "bio" }, { "User-Agent": "Mozilla/5.0" })).status, 204);
  const b = ok(await t.api("GET", `/brands/${brandId}`));
  const rep = ok(await t.call("GET", `/public/brand/${b.number}?days=0&fresh=1`));
  assert.equal(rep.page.clicks, 1); assert.equal(rep.products.find(p => p.id === productId).buy, 1);
  ok(await t.api("PUT", "/settings/terms_template", "Brand: {{brand}}\nFee: {{fee}}\n{{deliverables}}"));
  const link = ok(await t.api("POST", `/agreements/deal/${dealId}`, {}), 201);
  const page = ok(await t.call("GET", `/public/terms/${link.token}`)); assert.match(page.terms, /Brand: Legend of Toys\nFee: ₹5,000/);
  ok(await t.call("POST", `/public/terms/${link.token}/sign`, { name: "Riya Sharma", agree: true }));
  assert.equal((await t.call("POST", `/public/terms/${link.token}/sign`, { name: "Again", agree: true })).status, 409);
});

test("guards: delete a brand with deals, a posted concept, a deal's fee", async () => {
  assert.equal((await t.api("DELETE", `/brands/${brandId}`)).status, 409);
  const posted = ok(await t.api("GET", "/views/concepts?filter=posted")).items[0]; assert.equal((await t.api("DELETE", `/concepts/${posted.id}`)).status, 409);
  const fee = ok(await t.api("GET", `/earnings?deal_id=${dealId}`)).find(e => e.source === "fee"); assert.equal((await t.api("DELETE", `/earnings/${fee.id}`)).status, 409);
  assert.equal((await t.api("POST", "/concepts", { title: "" })).status, 422);
});

test("conversations: steps of intent → reply needed / follow up 3 & 7 days → agreed → Approve makes the deal from what was agreed", async () => {
  const ago = d => new Date(Date.now() - d * 864e5).toISOString();
  const base = { thread_key: "17840000000000001", name: "Chai Point", kind: "paid", priority: 4, brand: { name: "Chai Point" } };
  let r = ok(await t.call("POST", "/api/v1/leads/ingest", { items: [{ ...base, steps: [
    { at: ago(10), side: "them", intent: "rates_asked", summary: "Asked our rates for 1 reel + 2 stories, January launch", deliverables: [{ kind: "reel", qty: 1 }, { kind: "story", qty: 2 }] },
  ] }] }, { "X-Actor": "job" })).results[0];
  assert.equal(r.steps_added, 1); assert.equal(r.ball, "reply_needed"); assert.equal(r.needs_approval, true);
  // we answered 4 days ago → follow-up due (1st reminder)
  r = ok(await t.call("POST", "/api/v1/leads/ingest", { items: [{ ...base, steps: [
    { at: ago(10), side: "them", intent: "rates_asked", summary: "Asked our rates (re-read)" },   // older than the last step → ignored
    { at: ago(4), side: "us", intent: "rates_sent", summary: "Sent rates: ₹15,000 for the reel, stories free", fee: 15000 } ] }] }, { "X-Actor": "job" })).results[0];
  assert.equal(r.steps_added, 1, "re-reading the chat makes no duplicates");
  let l = ok(await t.api("GET", `/leads?ball=follow_up_due`)).find(x => x.id === r.lead_id); assert.ok(l, "follow-up due after 3 days"); assert.equal(l.reminder, 1); assert.equal(l.facts.fee, 15000);
  let today = ok(await t.api("GET", "/views/today")); assert.ok(today.follow_ups.some(x => x.id === r.lead_id));
  // an unread reply seen only in the preview, then the full read replaces it (hidden, not deleted)
  ok(await t.call("POST", "/api/v1/leads/ingest", { items: [{ ...base, preview_only: true, steps: [{ at: ago(1), side: "them", intent: "other", summary: "Preview: “Can you do 10k?”" }] }] }, { "X-Actor": "job" }));
  l = ok(await t.api("GET", "/leads")).find(x => x.id === r.lead_id); assert.equal(l.ball, "reply_needed"); assert.equal(l.last_step.preview, true);
  ok(await t.call("POST", "/api/v1/leads/ingest", { items: [{ ...base, steps: [
    { at: ago(1), side: "them", intent: "counter", summary: "Countered ₹10,000 + they send the product", fee: 10000, product: true },
    { at: ago(0.5), side: "us", intent: "agreed", summary: "Agreed ₹10,000 + product, post by 15 Jan", fee: 10000, deadline: "2027-01-15", product: true } ] }] }, { "X-Actor": "job" }));
  const all = ok(await t.api("GET", `/leads/${r.lead_id}/steps?all=1`)); assert.equal(all.filter(s => s.hidden).length, 1, "the preview step is kept, hidden");
  l = ok(await t.api("GET", "/leads")).find(x => x.id === r.lead_id);
  assert.equal(l.ball, "waiting"); assert.equal(l.ready_to_convert, true); assert.deepEqual([l.facts.fee, l.facts.deadline, l.facts.product], [10000, "2027-01-15", true]);
  today = ok(await t.api("GET", "/views/today")); assert.ok(today.ready_to_convert.some(x => x.id === r.lead_id));
  // Approve → the deal carries the agreed fee, deliverables, post-by and product; the chat shows on the deal
  const ap = ok(await t.api("POST", `/leads/${r.lead_id}/approve`)); assert.ok(ap.made.deal);
  const deal = ok(await t.api("GET", `/deals/${ap.made.deal}`)); assert.equal(deal.fee, 10000); assert.equal(deal.post_by, "2027-01-15"); assert.equal(deal.needs_product, 1);
  assert.equal(ok(await t.api("GET", `/leads/steps?deal_id=${ap.made.deal}`)).length, 4);
  l = ok(await t.api("GET", "/leads")).find(x => x.id === r.lead_id); assert.equal(l.stage, "converted");
  // 8 days of silence after our follow-up on a brand-new lead → 2nd reminder
  const q = ok(await t.call("POST", "/api/v1/leads/ingest", { items: [{ thread_key: "17840000000000002", name: "Quiet Co", kind: "barter", steps: [
    { at: ago(12), side: "them", intent: "enquiry", summary: "Barter collab?" }, { at: ago(8), side: "us", intent: "rates_sent", summary: "Sent media kit" }] }] }, { "X-Actor": "job" })).results[0];
  l = ok(await t.api("GET", "/leads")).find(x => x.id === q.lead_id); assert.equal(l.ball, "follow_up_due"); assert.equal(l.reminder, 2);
  ok(await t.api("POST", `/leads/${q.lead_id}/outcome`, { outcome: "declined", note: "Not our niche" }));
  l = ok(await t.api("GET", "/leads")).find(x => x.id === q.lead_id); assert.equal(l.ball, "none"); assert.equal(l.stage, "declined");
  // a WhatsApp conversation added by hand, with a backdated note
  const w = ok(await t.api("POST", "/leads", { name: "Sugar Cosmetics (WhatsApp)", channel: "whatsapp", kind: "paid", first: { at: ago(2), side: "them", intent: "brief", summary: "Shared a brief on WhatsApp" } }), 201);
  assert.equal(w.ball, "reply_needed"); assert.equal(w.platform, "whatsapp");
  ok(await t.api("POST", `/leads/${w.id}/steps`, { steps: [{ at: ago(3), side: "note", intent: "other", summary: "Call with their PR team", channel: "call" }] }));
  // an email conversation (Gmail thread) is a chat too
  const em = ok(await t.call("POST", "/api/v1/leads/ingest", { items: [{ platform: "email", thread_key: "email:18c2f0a1b2", folder: "inbox", name: "Nykaa (email)", kind: "paid", steps: [{ at: ago(1), side: "them", intent: "brief", summary: "Emailed a brief for 2 reels", channel: "email" }] }] }, { "X-Actor": "job" })).results[0];
  l = ok(await t.api("GET", "/leads")).find(x => x.id === em.lead_id); assert.equal(l.platform, "email"); assert.equal(l.ball, "reply_needed");
  // the job logs its run
  ok(await t.call("POST", "/api/v1/job-runs", { started_at: ago(0.01), finished_at: new Date().toISOString(), summary: "2 updates · 1 new lead", details: [{ lead_id: r.lead_id, name: "Chai Point", action: "update", steps: ["They countered ₹10k"] }] }, { "X-Actor": "job" }), 201);
  today = ok(await t.api("GET", "/views/today")); assert.equal(today.last_run.summary, "2 updates · 1 new lead");
  assert.equal(ok(await t.api("GET", "/job-runs"))[0].details[0].name, "Chai Point");
});
