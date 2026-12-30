// 🗂 The dashboard's back end: shubhkaprateek.com/admin talks to <worker>/admin/api.
//
// Where things live — all in your Cloudflare database (D1, binding STATS), nothing is committed to GitHub:
//   • enquiries + deals + their history → tables "enquiries", "events"
//   • products, brands (with their fixed 5-digit page numbers), reels, categories, featured, photos → bot/store.js
//     Every save is on the website within seconds (it reads GET /data live) — no deployment.
//
// Login: the X-Passcode header must equal the ADMIN_PASSCODE secret  (cd bot && npx wrangler secret put ADMIN_PASSCODE)
// Public: POST /enquiry — the media kit's enquiry form (shubhkaprateek.com/mediakit and /collab) saves into the database here.

import * as store from "./store.js";
import { brandClicks, couponCopies } from "./report.js";   // clicks on brand tracked links (/go/<brand code>)

const STATUSES = ["new", "hold", "confirmed", "product", "live", "shot", "edited", "delivered", "closed", "declined"];   // delivered = the work is done · closed = all dues cleared too
const DEAL_FIELDS = ["brand", "email", "package", "product_link", "message", "price", "payment", "payment_due", "product_value", "shoot_by", "post_by", "contact", "contacts", "notes", "source", "dispatched_on", "received_on", "live_on", "paid_on", "script", "non_negotiables", "instagram", "deliverables", "draft_on", "draft_link", "trial_reels", "txn_id", "payment_notes", "pitch_stats", "collab_on", "reels", "show_kit", "kit_views", "return_product", "returned_on", "deal_type", "deal_items", "no_product", "reel_code", "reel_days", "reel_lives", "affiliate", "affiliate_pct", "content_links"];
const now = () => new Date().toISOString();
const clip = (v, n = 2000) => String(v ?? "").slice(0, n);
const LONG = { script: 20000, non_negotiables: 5000, contacts: 5000, deliverables: 5000, trial_reels: 10000, content_links: 10000 };   // fields allowed to be longer than 2,000 characters

const DEFAULT_AGREEMENT_TEMPLATE = `COLLABORATION TERMS

Brand: {{brand}}
Project: {{project}}
Agreed fee: {{Fees}}

1. Scope
This collaboration covers:

Any additional deliverables or requirements must be discussed and agreed in writing.

2. Requirements and script approval
Please share all mandatory messages, product details, tags, references, visual requirements, and other specific instructions before the script is approved.

Script approval confirms the content direction. Requests that change the approved script or add requirements after approval may affect the schedule and may require additional work. Any additional fees will be discussed and agreed before that work begins.

3. Production timeline
We need four days after the script is approved to create the content.

Delays in script approval, product delivery, feedback, information, or other items needed to complete the work may delay the content schedule. We’ll share an updated timeline if a blocker affects production.

4. Content style and placement
The content will use natural, organic positioning in ShubhKaPrateek’s usual style. It will not use loud or overly promotional messaging.

5. Advertising and paid usage
No paid advertisements will be run as part of this collaboration. The agreed placement is organic only. Any advertising, boosting, whitelisting, or other paid use of the content must be discussed and agreed in writing before it happens.

6. Payment terms
If a fee applies, 50% is due when the first draft is shared, and the remaining 50% is due when the reel goes live.`;
const slugOf = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

let ready = false;
async function tables(env) {
  if (ready) return;
  await env.STATS.batch([
    env.STATS.prepare(`CREATE TABLE IF NOT EXISTS enquiries (id INTEGER PRIMARY KEY AUTOINCREMENT, created TEXT, updated TEXT, status TEXT,
      brand TEXT, email TEXT, package TEXT, product_link TEXT, message TEXT, price TEXT, payment TEXT, product_value TEXT,
      shoot_by TEXT, post_by TEXT, contact TEXT, notes TEXT, product_ids TEXT, reel_code TEXT)`),
    env.STATS.prepare("CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, enquiry_id INTEGER, at TEXT, text TEXT)"),
    env.STATS.prepare("CREATE TABLE IF NOT EXISTS agreements (id INTEGER PRIMARY KEY AUTOINCREMENT, enquiry_id INTEGER NOT NULL, token_hash TEXT NOT NULL UNIQUE, token TEXT NOT NULL, terms TEXT NOT NULL, snapshot TEXT NOT NULL, created TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, signed_name TEXT, signed_at TEXT, signed_ip TEXT, signed_ua TEXT)"),
    // content ideas: quick notes of reel / video ideas, for any of your accounts
    env.STATS.prepare("CREATE TABLE IF NOT EXISTS ideas (id INTEGER PRIMARY KEY AUTOINCREMENT, created TEXT, updated TEXT, text TEXT, account TEXT, status TEXT, link TEXT, notes TEXT, type TEXT)")
  ]);
  try { if (!((((await env.STATS.prepare("PRAGMA table_info(events)").all()).results) || []).some(c => c.name === "files"))) await env.STATS.prepare("ALTER TABLE events ADD COLUMN files TEXT").run(); } catch {}   // photos on your history notes
  try { if (!((((await env.STATS.prepare("PRAGMA table_info(ideas)").all()).results) || []).some(c => c.name === "type"))) await env.STATS.prepare("ALTER TABLE ideas ADD COLUMN type TEXT").run(); } catch {}
  try { if (!((((await env.STATS.prepare("PRAGMA table_info(ideas)").all()).results) || []).some(c => c.name === "enquiry_id"))) await env.STATS.prepare("ALTER TABLE ideas ADD COLUMN enquiry_id INTEGER").run(); } catch {}
  try { if (!((((await env.STATS.prepare("PRAGMA table_info(ideas)").all()).results) || []).some(c => c.name === "post_on"))) await env.STATS.prepare("ALTER TABLE ideas ADD COLUMN post_on TEXT").run(); } catch {}
  for (const col of ["product_ids TEXT", "post_link TEXT", "origin TEXT", "slot INTEGER"]) try { if (!((((await env.STATS.prepare("PRAGMA table_info(ideas)").all()).results) || []).some(c => c.name === col.split(" ")[0]))) await env.STATS.prepare(`ALTER TABLE ideas ADD COLUMN ${col}`).run(); } catch {}   // products to put live with the posted reel + its link   // the day it's planned to go live (content calendar)   // idea → the collab it's for
  // columns added later — only the missing ones are added (one quick look instead of ~25 tries every cold start)
  const have = new Set((((await env.STATS.prepare("PRAGMA table_info(enquiries)").all()).results) || []).map(c => c.name));
  for (const col of ["payment_due TEXT", "contacts TEXT", "source TEXT", "dispatched_on TEXT", "received_on TEXT", "live_on TEXT", "paid_on TEXT", "script TEXT", "non_negotiables TEXT", "instagram TEXT", "deliverables TEXT", "draft_on TEXT", "draft_link TEXT", "trial_reels TEXT", "txn_id TEXT", "payment_notes TEXT", "pitched TEXT", "pitch_stats TEXT", "collab_on TEXT", "reels TEXT", "show_kit TEXT", "kit_views TEXT", "return_product TEXT", "returned_on TEXT", "deal_type TEXT", "deal_items TEXT", "no_product TEXT", "reel_days TEXT", "reel_lives TEXT", "affiliate TEXT", "affiliate_pct TEXT", "content_links TEXT"]) { if (!have.has(col.split(" ")[0])) try { await env.STATS.prepare(`ALTER TABLE enquiries ADD COLUMN ${col}`).run(); } catch {} }
  // there's no "replied" status any more: those go back to New, and their "Status → replied" log lines are dropped
  // there's no "Product received" status: those deals are Ongoing
  try { await env.STATS.batch([env.STATS.prepare("UPDATE enquiries SET status = 'live' WHERE status = 'received'"),
    env.STATS.prepare("UPDATE enquiries SET status = 'new' WHERE status = 'replied'"),
    env.STATS.prepare("UPDATE enquiries SET deal_type = 'ugc' WHERE (deal_type IS NULL OR deal_type = '') AND package LIKE 'UGC%'"),   // deal type: UGC deals from their package name
    env.STATS.prepare("DELETE FROM events WHERE text = 'Status → replied'")]); } catch {}
  ready = true;
}
const logEvent = (env, id, text) => env.STATS.prepare("INSERT INTO events (enquiry_id, at, text) VALUES (?, ?, ?)").bind(id, now(), clip(text, 300)).run();
const getEnquiry = async (env, id) => env.STATS.prepare("SELECT * FROM enquiries WHERE id = ?").bind(id).first();

function cors(env, extra = {}) {
  return { "Access-Control-Allow-Origin": env.SITE_URL || "https://shubhkaprateek.com", "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Passcode", "Vary": "Origin", "Cache-Control": "no-store", ...extra };
}
const json = (env, body, status = 200) => new Response(JSON.stringify(body), { status, headers: cors(env, { "Content-Type": "application/json" }) });

// A package's price + payment type, from the media kit (data/portfolio.json): "Option 2 — …" → ₹3,000 · Paid,
// the barter card → Barter. Used to pre-fill a new enquiry's deal — you can change them in the dashboard.
async function packageDefaults(env, h, name) {
  const k = await kitFile(env, h);
  const p = [...(k.packages || []), ...(k.privatePackages || []), ...((k.ugc || {}).packages || [])].find(x => x.name === name);
  if (p) return { price: p.price || "", payment: "Paid" };
  if (k.barter && k.barter.title && k.barter.title === name) return { price: "", payment: "Barter" };
  return { price: "", payment: "" };
}

// ---------------------------------------------------------------- public: the media kit's enquiry form
async function onEnquiry(req, env, h) {
  if (!env.STATS) return json(env, { error: "not set up" }, 503);
  let b; try { b = await req.json(); } catch { return json(env, { error: "bad request" }, 400); }
  if (b.botcheck) {                                                              // a spam bot filled the hidden box: not saved, but you still hear about it
    await h.notify(env, `🤖 <b>Spam enquiry blocked</b> (not saved) — ${h.esc(clip(b.brand, 120) || "no name")}${b.email ? " · " + h.esc(clip(b.email, 200)) : ""}`).catch(() => {});
    return json(env, { ok: true });
  }
  const brand = clip(b.brand, 120).trim(), email = clip(b.email, 200).trim();
  if (!brand || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    await h.notify(env, `⚠️ <b>Enquiry not saved</b> — missing brand name or a valid email: ${h.esc(brand || "no name")}${email ? " · " + h.esc(email) : ""}`).catch(() => {});
    return json(env, { error: "Please add your brand name and email." }, 400);
  }
  await tables(env);
  const t = now();
  const d = await packageDefaults(env, h, clip(b.package, 120));
  const via = b.via === "ugc" ? "Sent from the UGC packages link (/ugc) — they saw your UGC rates" : b.via === "collab" ? "Sent from the collab packages link (/collab) — they saw your rates" : b.via === "mediakit" ? "Sent from the media kit link (/mediakit) — no rates shown" : "";
  const r = await env.STATS.prepare(`INSERT INTO enquiries (created, updated, status, brand, email, package, product_link, message, price, payment, product_ids, source, notes, deal_type)
    VALUES (?, ?, 'new', ?, ?, ?, ?, ?, ?, ?, '[]', 'brand', ?, ?)`).bind(t, t, brand, email, clip(b.package, 120), clip(b.link, 500), clip(b.message, 2000), d.price, d.payment, via, b.via === "ugc" ? "ugc" : "collab").run();
  const id = r.meta && r.meta.last_row_id;
  if (id) await logEvent(env, id, "Enquiry received");
  await h.notify(env, `📩 <b>New enquiry</b> — ${h.esc(brand)}${b.package ? "\n" + h.esc(clip(b.package, 120)) : ""}\nOpen the dashboard: ${h.esc((env.SITE_URL || "https://shubhkaprateek.com") + "/admin")}`).catch(() => {});   // a ping on your phone
  return json(env, { ok: true });
}

// ---------------------------------------------------------------- brand page numbers (bot/brands.json)

// ---------------------------------------------------------------- the dashboard's API
export async function adminHttp(req, env, url, h) {
  if (url.pathname !== "/admin/api" && url.pathname !== "/enquiry" && url.pathname !== "/terms/api") return null;
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(env) });
  if (url.pathname === "/enquiry") return req.method === "POST" ? onEnquiry(req, env, h) : json(env, { error: "POST only" }, 405);
  if (url.pathname === "/terms/api") return req.method === "POST" ? agreementPublic(req, env) : json(env, { error: "POST only" }, 405);
  if (!env.ADMIN_PASSCODE || req.headers.get("X-Passcode") !== env.ADMIN_PASSCODE)
    return json(env, { error: env.ADMIN_PASSCODE ? "wrong passcode" : "no passcode set" }, 401);
  if (!env.STATS) return json(env, { error: "The database (STATS) isn't connected." }, 503);
  let a; try { a = await req.json(); } catch { return json(env, { error: "bad request" }, 400); }
  try {
    await tables(env);
    const out = await run(a, env, h);
    return json(env, out ?? { ok: true });
  } catch (e) {
    console.error(e);
    return json(env, { error: String(e.message || e).slice(0, 300) }, 400);
  }
}

// the media kit's content (/mediakit, /collab, /ugc — text, numbers, packages…) lives in the database (settings → "portfolio"),
// edited from the dashboard's Media kit page. The first time, it's copied from data/portfolio.json on GitHub.
// (brands + brandCollabs aren't in it: those come from your deals, see syncKit)
export async function kitFile(env, h) {
  const k = await store.getSetting(env, "portfolio", null);
  if (k && typeof k === "object") return k;
  let f = {}; try { f = await h.readJson(env, "data/portfolio.json"); } catch { return {}; }
  const { _help, brands, brandCollabs, ...rest } = f || {};
  if (Object.keys(rest).length) await store.setSetting(env, "portfolio", rest);
  return rest;
}

async function load(env, h) {
  await store.ensure(env, h);
  const [products, reels, categories, featured, brands] = await Promise.all([store.readProducts(env), store.readReels(env), store.readCategories(env), store.getFeatured(env), store.readBrands(env)]);
  const enquiries = (await env.STATS.prepare("SELECT * FROM enquiries ORDER BY id DESC").all()).results || [];
  const events = (await env.STATS.prepare("SELECT * FROM events ORDER BY id DESC LIMIT 2000").all()).results || [];
  const agreements = (await env.STATS.prepare("SELECT id, enquiry_id, terms, snapshot, created, active, signed_name, signed_at, signed_ip, signed_ua, token FROM agreements ORDER BY id DESC").all()).results || [];
  const ideas = await readIdeas(env);
  enquiries.forEach(e => { try { e.product_ids = JSON.parse(e.product_ids || "[]"); } catch { e.product_ids = []; } });
  const kit = await kitFile(env, h);
  const packages = [...[...(kit.packages || []), ...(kit.privatePackages || []).map(p => ({ ...p, private: true }))].map(p => ({ name: p.name, price: p.price || "", payment: "Paid", items: p.items || [], private: !!p.private })), ...((kit.ugc || {}).packages || []).map(p => ({ name: p.name, price: p.price || "", payment: "Paid", items: p.items || [], ugc: true })), ...(kit.barter && kit.barter.title ? [{ name: kit.barter.title, price: "", payment: "Barter" }] : [])];
  // one-time: the 3 Samvardhan Mart collabs (not the link swap) send their products back
  if (!(await store.getSetting(env, "fix:samvardhan-return", null))) {
    await env.STATS.prepare("UPDATE enquiries SET return_product = '1' WHERE lower(brand) LIKE 'samvardhan%' AND COALESCE(package, '') <> 'After-live pitch' AND COALESCE(reel_code, '') <> 'DfJSWTLSvaV' AND status <> 'declined'").run();
    await store.setSetting(env, "fix:samvardhan-return", new Date().toISOString());
    for (const e of enquiries) if (/^samvardhan/i.test(e.brand || "") && (e.package || "") !== "After-live pitch" && (e.reel_code || "") !== "DfJSWTLSvaV" && e.status !== "declined") e.return_product = "1";
  }
  // one-time: deals already Delivered / Closed get every deliverable on their checklist ticked done
  if (!(await store.getSetting(env, "fix:delivered-deliverables", null))) {
    const ups = [];
    for (const e of enquiries) {
      if (!["delivered", "closed"].includes(e.status) || !e.deliverables) continue;
      let d; try { d = JSON.parse(e.deliverables); } catch { continue; }
      let n = 0;
      for (const v of Object.values(d.items || {})) if (v && v.on && !v.done) { v.done = true; n++; }
      for (const x of d.extra || []) if (x && !x.done) { x.done = true; n++; }
      if (n) { e.deliverables = JSON.stringify(d); ups.push(env.STATS.prepare("UPDATE enquiries SET deliverables = ? WHERE id = ?").bind(e.deliverables, e.id)); }
    }
    if (ups.length) await env.STATS.batch(ups);
    await store.setSetting(env, "fix:delivered-deliverables", new Date().toISOString());
  }
  await syncKit(env, h, reels, enquiries);
  const kitAuto = await store.getSetting(env, "kit", {});
  const featuredPlan = await store.getSetting(env, "featuredPlan", []);
  let clicks = {}; try { clicks = await brandClicks(env); } catch (e) { console.error(e); }   // clicks on each brand's tracked link
  for (const b of Object.values(brands)) b.clicks = clicks[b.dbId] || { all: 0, d7: 0, d30: 0, from: {} };
  const agreementTemplate = await store.getSetting(env, "agreementTemplate", DEFAULT_AGREEMENT_TEMPLATE);
  for (const a of agreements) a.url = a.active && a.token ? `${env.SITE_URL || "https://shubhkaprateek.com"}/terms.html?t=${a.token}` : "";
  let copies = {}; try { copies = await couponCopies(env); } catch {}   // discount codes copied, per product
  return { products, reels, categories, featured, brands, enquiries, events, agreements, agreementTemplate, packages, ideas, kit, kitAuto, featuredPlan, copies };
}
// Private terms use random bearer links. Admin responses may retrieve an active token for copying; the public endpoint looks it up by its SHA-256 hash.
const tokenHash = async token => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))), b => b.toString(16).padStart(2, "0")).join("");
async function agreementPublic(req, env) {
  await tables(env);
  let a; try { a = await req.json(); } catch { return json(env, { error: "bad request" }, 400); }
  const token = String(a.token || "");
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return json(env, { error: "This terms link is invalid or expired." }, 404);
  const row = await env.STATS.prepare("SELECT id, terms, snapshot, created, signed_name, signed_at FROM agreements WHERE token_hash = ? AND active = 1").bind(await tokenHash(token)).first();
  if (!row) return json(env, { error: "This terms link is invalid or expired." }, 404);
  if (a.action === "view") return json(env, { agreement: row });
  if (a.action !== "sign") return json(env, { error: "Unknown action" }, 400);
  const name = String(a.name || "").trim().replace(/\s+/g, " ").slice(0, 160);
  if (!name || a.agree !== true) return json(env, { error: "Enter your full name and confirm that you agree to the terms." }, 400);
  if (row.signed_at) return json(env, { error: "These terms have already been signed." }, 409);
  const at = now(), ip = String(req.headers.get("CF-Connecting-IP") || "").slice(0, 100), ua = String(req.headers.get("User-Agent") || "").slice(0, 500);
  const result = await env.STATS.prepare("UPDATE agreements SET signed_name = ?, signed_at = ?, signed_ip = ?, signed_ua = ? WHERE id = ? AND signed_at IS NULL AND active = 1").bind(name, at, ip, ua, row.id).run();
  if (!result.meta?.changes) return json(env, { error: "These terms have already been signed." }, 409);
  await env.STATS.prepare("INSERT INTO events (enquiry_id, at, text) SELECT enquiry_id, ?, ? FROM agreements WHERE id = ?").bind(at, `Terms signed by ${name}`, row.id).run();
  return json(env, { ok: true, signedName: name, signedAt: at });
}
const readIdeas = async env => (await env.STATS.prepare("SELECT * FROM ideas ORDER BY id DESC").all()).results || [];

// ---------------------------------------------------------------- the media kit's brand lists, from your deals
// The media kit's brandCollabs (the reels carousel) + brands ("Brands we've worked with") come from your deals:
// every Live or Delivered deal with a reel on the website, unless you untick "Show on media kit".
// Worked out whenever the dashboard loads or saves; the media kit reads them live at GET /kit.
async function syncKit(env, h, reels, enquiries) {
  if (!Array.isArray(reels)) return;
  const codeOf = r => ((r.reel || "").match(h.REEL_RE) || [])[1] || "";
  const order = new Map(reels.map(r => [codeOf(r).toLowerCase(), { id: +r.id || 0, code: codeOf(r), cover: r.cover || "" }]));
  const shown = enquiries.filter(e => ["live", "shot", "edited", "delivered", "closed"].includes(e.status) && e.show_kit !== "0");
  const collabs = [], seen = new Set();
  for (const e of shown) {
    let more = []; try { more = JSON.parse(e.reels || "[]"); } catch {}
    [e.reel_code, ...(Array.isArray(more) ? more : [])].filter(Boolean).forEach((c, i) => {
      const r = order.get(String(c).toLowerCase()); if (!r || seen.has(r.code)) return;   // only reels that are on the website (they have a cover)
      seen.add(r.code); collabs.push({ id: r.id, brand: String(e.brand || "").trim(), code: r.code, cover: r.cover || "", views: i === 0 ? String(e.kit_views || "").trim() : "" });
    });
  }
  collabs.sort((a, b) => b.id - a.id);
  const brandCollabs = collabs.map(({ brand, code, cover, views }) => ({ brand, code, views, ...(cover ? { cover } : {}) }));
  const ig = v => !v ? "" : /^https?:/.test(v) ? v : "https://www.instagram.com/" + String(v).replace(/^@/, "") + "/";
  const B = await store.readBrands(env), logoOf = n => (Object.values(B).find(b => String(b.name || "").trim().toLowerCase() === String(n).trim().toLowerCase()) || {}).logo || "";
  const brandsSeen = new Map();
  for (const c of collabs) if (!brandsSeen.has(c.brand.toLowerCase())) {
    const e = shown.find(x => String(x.brand || "").trim().toLowerCase() === c.brand.toLowerCase() && x.instagram);
    brandsSeen.set(c.brand.toLowerCase(), { name: c.brand, link: e ? ig(e.instagram) : "", logo: logoOf(c.brand) });
  }
  // collabs done as stories / posts (no reel on the website) still count as brands we've worked with
  for (const e of shown) { const name = String(e.brand || "").trim(); let cl = []; try { cl = JSON.parse(e.content_links || "[]"); } catch {}
    if (name && Array.isArray(cl) && cl.length && !brandsSeen.has(name.toLowerCase())) brandsSeen.set(name.toLowerCase(), { name, link: e.instagram ? ig(e.instagram) : "", logo: logoOf(name) }); }
  const brandsList = [...brandsSeen.values()];
  // "Brands we're currently working with": open deals (confirmed / ongoing) whose reel isn't out yet — untick "Show on media kit" to hide one
  const current = new Map();
  for (const e of enquiries) {
    const name = String(e.brand || "").trim();
    if (!name || !["confirmed", "product", "live", "shot", "edited"].includes(e.status) || e.live_on || e.show_kit === "0" || current.has(name.toLowerCase())) continue;
    const withIg = enquiries.find(x => String(x.brand || "").trim().toLowerCase() === name.toLowerCase() && x.instagram);
    current.set(name.toLowerCase(), { name, link: withIg ? ig(withIg.instagram) : "", logo: logoOf(name) });
  }
  const next = { brandCollabs, brands: brandsList, current: [...current.values()] };
  if (JSON.stringify(await store.getSetting(env, "kit", null)) !== JSON.stringify(next)) await store.setSetting(env, "kit", next);   // the media kit reads it at GET /kit
}

// ---- content pieces ⇄ collabs. A collab's reels are content pieces (rows in ideas with enquiry_id); the deal keeps its own
// reel fields (reel_code / live_on / reels / reel_lives) in sync, so Earnings, Delivered checks and the media kit keep working.
const codeIn = link => ((String(link || "")).match(/\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]{5,})/) || [])[1] || "";
async function piecesOf(env, id) { return (await env.STATS.prepare("SELECT * FROM ideas WHERE enquiry_id = ? AND status <> 'dropped' ORDER BY COALESCE(CAST(slot AS INTEGER), 99), id").bind(+id).all()).results || []; }
// a reel went live on the deal (from the deal page) → the first piece that isn't posted yet becomes Posted with that link
async function pieceDone(env, id, code, liveOn) {
  if (!code) return; const ps = await piecesOf(env, id);
  if (ps.some(p => codeIn(p.post_link).toLowerCase() === code.toLowerCase())) return;
  const p = ps.find(x => x.status !== "posted"); if (!p) return;
  await env.STATS.prepare("UPDATE ideas SET status = 'posted', post_link = ?, post_on = COALESCE(post_on, ?), updated = ? WHERE id = ?").bind(`https://www.instagram.com/reel/${code}/`, String(liveOn || now()).slice(0, 10), now(), p.id).run();
}
// the deal's Ongoing stage follows its pieces: the least advanced piece that isn't posted
async function dealStageFromPieces(env, id) {
  const e = await getEnquiry(env, id); if (!e || !["live", "shot", "edited"].includes(e.status)) return;
  const open = (await piecesOf(env, id)).filter(p => p.status !== "posted"); if (!open.length) return;
  const rank = { idea: 0, planned: 0, toshoot: 0, shot: 1, edited: 2 }, low = Math.min(...open.map(p => rank[p.status] ?? 0));
  const st = ["live", "shot", "edited"][low];
  if (st !== e.status) { await env.STATS.prepare("UPDATE enquiries SET status = ?, updated = ? WHERE id = ?").bind(st, now(), e.id).run(); await logEvent(env, e.id, `Status → ${st} (from its content)`); }
}

async function run(a, env, h) {
  const op = String(a.op || "");
  await store.ensure(env, h);
  const S = () => Promise.all([store.readProducts(env), store.readReels(env)]).then(([products, reels]) => ({ products, reels }));
  const codeOf = r => ((r.reel || "").match(h.REEL_RE) || [])[1] || "";

  if (op === "load") return load(env, h);

  if (op === "agreement.template.save") {
    const text = clip(a.text, 20000).trim();
    await store.setSetting(env, "agreementTemplate", text);
    return load(env, h);
  }
  if (op === "agreement.create") {
    const e = await getEnquiry(env, a.id); if (!e) throw new Error("That deal is gone");
    const terms = clip(a.terms, 20000).trim(); if (!terms) throw new Error("Add the terms before generating a link");
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    let binary = ""; for (const b of bytes) binary += String.fromCharCode(b);
    const token = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    const created = now(), snapshot = { brand: e.brand || "", email: e.email || "", package: e.package || "", deal_type: e.deal_type || "", price: e.price || "", payment: e.payment || "" };
    await env.STATS.prepare("UPDATE agreements SET active = 0 WHERE enquiry_id = ? AND active = 1").bind(e.id).run();
    const r = await env.STATS.prepare("INSERT INTO agreements (enquiry_id, token_hash, token, terms, snapshot, created, active) VALUES (?, ?, ?, ?, ?, ?, 1)").bind(e.id, await tokenHash(token), token, terms, JSON.stringify(snapshot), created).run();
    await logEvent(env, e.id, "Terms link generated");
    const site = env.SITE_URL || "https://shubhkaprateek.com";
    return { ...(await load(env, h)), agreementUrl: `${site}/terms.html?t=${token}`, agreementId: r.meta?.last_row_id };
  }
  // ---- enquiries / deals
  if (op === "enquiry.add" || op === "enquiry.update") {
    const p = a.patch || {};
    if (op === "enquiry.add") {
      const t = now();
      const d = await packageDefaults(env, h, clip(p.package, 120));
      const r = await env.STATS.prepare("INSERT INTO enquiries (created, updated, status, brand, email, package, price, payment, product_ids) VALUES (?, ?, 'new', ?, ?, ?, ?, ?, '[]')")
        .bind(t, t, clip(p.brand, 120) || "New brand", clip(p.email, 200), clip(p.package, 120), d.price, d.payment).run();
      const id = r.meta.last_row_id;
      // everything else filled in the form (price/payment here replace the package's defaults)
      const sets = [], vals = [];
      for (const k of DEAL_FIELDS) if (!["brand", "email", "package"].includes(k) && clip(p[k], LONG[k] || 2000).trim()) { sets.push(`${k} = ?`); vals.push(clip(p[k], LONG[k] || 2000)); }
      if (sets.length) await env.STATS.prepare(`UPDATE enquiries SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, id).run();
      await logEvent(env, id, "Added by you");
      await h.notify(env, `📝 <b>Enquiry added in the dashboard</b> — ${h.esc(clip(p.brand, 120) || "New brand")}${p.package ? "\n" + h.esc(clip(p.package, 120)) : ""}`).catch(() => {});
      // pitched from a reel you already posted: link the reel + its products to this deal
      const pm = String(a.reel || "").match(/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]{5,})/) || String(a.reel || "").match(/^([A-Za-z0-9_-]{5,})$/);
      if (pm) {
        const code = pm[1]; let ids = [];
        try { const { reels } = await S(); const r = reels.find(x => codeOf(x).toLowerCase() === code.toLowerCase()); if (r) ids = (r.products || []).map(Number); } catch {}
        await env.STATS.prepare("UPDATE enquiries SET reel_code = ?, product_ids = ?, pitched = '1', source = COALESCE(source, 'us') WHERE id = ?").bind(code, JSON.stringify(ids), id).run();
        await logEvent(env, id, `Pitched from your reel ${code}`);
      }
      return { ...(await load(env, h)), newId: id };
    }
    const e = await getEnquiry(env, a.id); if (!e) throw new Error("That enquiry is gone");
    const sets = [], vals = [];
    for (const k of DEAL_FIELDS) if (k in p) { sets.push(`${k} = ?`); vals.push(clip(p[k], LONG[k] || 2000)); }
    let status = p.status;
    // the product arrived (📬 button or the date filled in) → the deal is Ongoing
    if (!status && p.received_on && !e.received_on && ["new", "hold", "confirmed", "product"].includes(e.status)) status = "live";
    // a pitched reel is already up: confirming the collab makes it Live straight away, and puts the brand on the reel's products
    if (status === "confirmed" && e.pitched === "1" && e.reel_code) {
      status = "live";
      await logEvent(env, e.id, "Collab confirmed — the reel was already live");
      const ids = (() => { try { return JSON.parse(e.product_ids || "[]").map(Number); } catch { return []; } })();
      if (ids.length) {
        const { products } = await S();
        let changed = false;
        for (const pr of products) if (ids.includes(+pr.id) && !String(pr.brand || "").trim()) { pr.brand = e.brand; changed = true; }
        if (changed) await store.writeProducts(env, products);
        else await store.brandId(env, e.brand);                            // gives the brand its page number if it's new
      }
    }
    // a deal can't be marked Delivered / Closed until its reel (or story / post) link + date are in (Decline it if it's dropped)
    if (["delivered", "closed"].includes(status) && status !== e.status && !["delivered", "closed"].includes(e.status)) {
      const code = "reel_code" in p ? p.reel_code : e.reel_code, live = "live_on" in p ? p.live_on : e.live_on;
      let posted = []; try { posted = JSON.parse(("content_links" in p ? p.content_links : e.content_links) || "[]"); } catch {}   // a story / post counts too (not every deal is a reel)
      if (!(code && live) && !(Array.isArray(posted) && posted.length)) throw new Error("Add the reel — or the story / post link — and its date first, or Decline the deal if it was dropped");
    }
    if (status && !STATUSES.includes(status)) throw new Error(`Unknown status "${status}" — the bot is older than the dashboard: run make deploy-bot`);
    if (status && STATUSES.includes(status) && status !== e.status) { sets.push("status = ?"); vals.push(status); await logEvent(env, e.id, `Status → ${status}`); }
    // marked Closed → all dues cleared: a paid deal that has no Payment received date gets today's
    if (status === "closed" && status !== e.status && !(p.paid_on || e.paid_on) && (String(p.price ?? e.price ?? "").replace(/[^\d]/g, "") || (p.payment ?? e.payment) === "Paid")) {
      const i = sets.indexOf("paid_on = ?"), d = now().slice(0, 10); if (i >= 0) vals[i] = d; else { sets.push("paid_on = ?"); vals.push(d); }
      await logEvent(env, e.id, "Payment marked received (deal closed)");
    }
    // marked Delivered (or Closed) → every deliverable on the checklist is done
    if (["delivered", "closed"].includes(status) && status !== e.status && !(status === "closed" && e.status === "delivered")) {
      let d; try { d = JSON.parse(("deliverables" in p ? p.deliverables : e.deliverables) || "{}"); } catch { d = {}; }
      if (d && (d.items || d.extra)) {
        let n = 0;
        for (const v of Object.values(d.items || {})) if (v && v.on && !v.done) { v.done = true; n++; }
        for (const x of d.extra || []) if (x && !x.done) { x.done = true; n++; }
        if (n) { const i = sets.indexOf("deliverables = ?"); if (i >= 0) vals[i] = JSON.stringify(d); else { sets.push("deliverables = ?"); vals.push(JSON.stringify(d)); } await logEvent(env, e.id, `All deliverables ticked done (${n})`); }
      }
    }
    if (sets.length) await env.STATS.prepare(`UPDATE enquiries SET ${sets.join(", ")}, updated = ? WHERE id = ?`).bind(...vals, now(), e.id).run();
    return load(env, h);
  }
  // ---- your own notes in a deal's history ("Shared product links with the brand"), at the time you pick
  if (op === "enquiry.note") {
    const photos = [].concat(a.photos || []).filter(x => /^data:(image\/|application\/pdf)/.test(String(x))).slice(0, 6);   // photos + PDFs (invoices)
    if (photos.some(x => String(x).length > 1.9e6)) throw new Error("That file is too big — keep it under 1.4 MB");
    const text = clip(a.text, 300).trim() || (photos.length ? (photos.every(x => /^data:application\/pdf/.test(x)) ? "📄 PDF" : "📎 Photo" + (photos.length > 1 ? "s" : "")) : ""); if (!text) throw new Error("Write what happened first");
    const e = await getEnquiry(env, a.id); if (!e) throw new Error("That enquiry is gone");
    const at = !isNaN(Date.parse(a.at)) ? new Date(a.at).toISOString() : now();
    const files = [];   // supporting photos (screenshots, chats, the parcel…) — stored in the database, under a random name
    for (const ph of photos) { const pdf = /^data:application\/pdf/.test(ph);
      files.push(await store.putImage(env, `note-${e.id}-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}.${pdf ? "pdf" : "jpg"}`, ph, pdf ? "application/pdf" : "image/jpeg")); }
    await env.STATS.batch([env.STATS.prepare("INSERT INTO events (enquiry_id, at, text, files) VALUES (?, ?, ?, ?)").bind(e.id, at, "✍️ " + text, files.length ? JSON.stringify(files) : null),
      env.STATS.prepare("UPDATE enquiries SET updated = ? WHERE id = ?").bind(now(), e.id)]);
    return load(env, h);
  }
  if (op === "enquiry.noteDelete") {
    const ev = await env.STATS.prepare("SELECT files FROM events WHERE id = ? AND text LIKE '✍️ %'").bind(+a.eventId).first();
    if (ev && ev.files) try { await store.deleteImageUrls(env, JSON.parse(ev.files)); } catch {}
    await env.STATS.prepare("DELETE FROM events WHERE id = ? AND text LIKE '✍️ %'").bind(+a.eventId).run();
    return load(env, h);
  }
  if (op === "enquiry.delete") {
    await env.STATS.batch([env.STATS.prepare("DELETE FROM enquiries WHERE id = ?").bind(a.id), env.STATS.prepare("DELETE FROM events WHERE enquiry_id = ?").bind(a.id)]);
    return load(env, h);
  }

  // ---- read a product page: name, photo, guessed categories + brand
  if (op === "fetch") {
    const p = { name: clip(a.name, 200), variants: [{ name: "Default", link: clip(a.link, 1000) }] };
    await h.enrichProduct(p);
    const cats = h.flattenCats(await store.readCategories(env));
    return { name: p.needsName ? "" : p.name, image: p.variants[0].image || "", category: h.guessCategories(p.name + " " + (p.pageTitle || ""), cats), brand: h.guessBrand(p.variants[0].link) };
  }

  // ---- products
  if (op === "product.save") {
    const { products } = await S();
    const x = a.product || {};
    if (!clip(x.name, 200).trim()) throw new Error("Add the product's name");
    let p = x.id != null ? products.find(q => q.id === +x.id) : null;
    const isNew = !p;
    if (isNew) { p = { id: Math.max(0, ...products.map(q => +q.id || 0)) + 1 }; products.push(p); }
    let image = clip(x.image, 1000);
    const oldImage = ((p.variants || [])[0] || {}).image || "";
    if (a.photo) image = await store.putImage(env, `p${p.id}-${h.slug(x.name)}-${Date.now().toString(36)}.jpg`, a.photo);   // uploaded from the phone (base64 jpg)
    const variants = (p.variants && p.variants.length ? p.variants : [{ name: "Default" }]).map((v, i) => i ? v : { ...v, link: clip(x.link, 1000), image });
    Object.assign(p, { name: clip(x.name, 200).trim(), brand: clip(x.brand, 120).trim(), category: [].concat(x.category || []).map(c => clip(c, 60)), variants });
    // a new product added for a collab whose reel isn't live yet stays off the website until the reel goes live
    if (isNew && a.enquiryId) { const e0 = await getEnquiry(env, a.enquiryId); if (e0 && !e0.live_on && !e0.reel_code) p.hidden = true; }
    if ("hidden" in x) { if (x.hidden) p.hidden = true; else delete p.hidden; }
    if ("coupon" in x) { const c = store.cleanCoupon(x.coupon); if (c) p.coupon = c; else delete p.coupon; }   // this product's own code (else the brand's)   // the "Hidden from the website" box in the product form
    await store.writeProducts(env, products);
    if (oldImage && oldImage !== image) await store.deleteImageUrls(env, [oldImage]);
    if (a.enquiryId) {                                                 // part of a collab → link it + move the status on
      const e = await getEnquiry(env, a.enquiryId);
      if (e) {
        const ids = [...new Set([...(JSON.parse(e.product_ids || "[]")), p.id])];
        const status = ["new", "hold", "confirmed"].includes(e.status) ? "product" : e.status;
        await env.STATS.prepare("UPDATE enquiries SET product_ids = ?, status = ?, brand = COALESCE(NULLIF(brand, ''), ?), updated = ? WHERE id = ?").bind(JSON.stringify(ids), status, p.brand, now(), e.id).run();
        await logEvent(env, e.id, `Product added: ${p.name}`);
      }
    }
    return { ...(await load(env, h)), savedId: p.id };
  }
  if (op === "product.delete" || op === "reel.delete") {
    const { products, reels } = await S();
    const target = op === "reel.delete" ? { reel: clip(a.code, 40) } : { products: products.filter(p => p.id === +a.id) };
    if (!target.reel && !target.products.length) throw new Error("Already gone");
    const plan = h.planDelete(target, products, reels); if (!plan) throw new Error("Already gone");
    const outp = h.applyDelete(plan, products, reels);
    await store.writeReels(env, outp.reels);
    await store.writeProducts(env, outp.products);
    await store.deleteImageUrls(env, [...plan.reels.map(r => r.cover), ...plan.products.flatMap(p => (p.variants || []).map(v => v.image))]);
    return load(env, h);
  }

  // ---- reels: paste the link + pick its products → live
  // ---- reel 2, 3… of a collab (brands that asked for more than one): kept in reels (codes) + reel_lives {code: live date}
  if (op === "enquiry.addReel" || op === "enquiry.removeReel") {
    const e = await getEnquiry(env, a.id); if (!e) throw new Error("That deal is gone");
    let codes = [], lives = {}; try { codes = JSON.parse(e.reels || "[]"); } catch {} try { lives = JSON.parse(e.reel_lives || "{}") || {}; } catch {}
    if (!Array.isArray(codes)) codes = [];
    if (op === "enquiry.removeReel") {
      codes = codes.filter(c => String(c).toLowerCase() !== String(a.code || "").toLowerCase()); delete lives[a.code];
      await env.STATS.prepare("UPDATE enquiries SET reels = ?, reel_lives = ?, updated = ? WHERE id = ?").bind(JSON.stringify(codes), JSON.stringify(lives), now(), e.id).run();
      await logEvent(env, e.id, `Reel removed from the collab: ${a.code}`);
      return load(env, h);
    }
    const code = (String(a.link || "").match(h.REEL_RE) || [])[1]; if (!code) throw new Error("That doesn't look like an Instagram reel link");
    if (!e.reel_code) throw new Error("Add the first reel first");
    if ([e.reel_code, ...codes].some(c => String(c).toLowerCase() === code.toLowerCase())) throw new Error("That reel is already on this collab");
    const liveOn = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(a.liveOn || "") ? a.liveOn : now().slice(0, 10);
    codes.push(code); lives[code] = liveOn;
    await env.STATS.prepare("UPDATE enquiries SET reels = ?, reel_lives = ?, updated = ? WHERE id = ?").bind(JSON.stringify(codes), JSON.stringify(lives), now(), e.id).run();
    await logEvent(env, e.id, `Reel ${codes.length + 1} live: ${code}`);
    await pieceDone(env, e.id, code, liveOn);
    // collab with website products → this reel gets its own reel page too, linked to the same products
    const ids = (() => { try { return JSON.parse(e.product_ids || "[]").map(Number).filter(Boolean); } catch { return []; } })();
    return run({ op: "reel.save", link: `https://www.instagram.com/reel/${code}/`, products: ids, allowEmpty: true }, env, h);
  }
  // ---- every collab gets one content piece per reel it owes (count worked out by the dashboard from Deliverables)
  if (op === "content.ensure") {
    await tables(env); const t = now(); let made = 0;
    for (const n of [].concat(a.needs || []).slice(0, 60)) {
      const e = await getEnquiry(env, n.id); if (!e || e.status === "declined") continue;
      // ideas you'd already linked to this collab count as its first pieces: number them before adding any
      let ps = await piecesOf(env, e.id);
      if (ps.some(p => p.slot == null || p.slot === "")) { const used = new Set(ps.filter(p => p.slot != null && p.slot !== "").map(p => +p.slot)); let k = 0;
        for (const p of ps.filter(p => p.slot == null || p.slot === "").sort((a, b) => a.id - b.id)) { while (used.has(k)) k++; used.add(k); await env.STATS.prepare("UPDATE ideas SET slot = ? WHERE id = ?").bind(k, p.id).run(); }
        ps = await piecesOf(env, e.id); }
      const J = (v, d) => { try { return JSON.parse(v || "") ?? d; } catch { return d; } };
      const lives = J(e.reel_lives, {}), days = J(e.reel_days, []), pids = J(e.product_ids, []);
      const posted = [e.pitched === "1" ? null : e.reel_code, ...[].concat(J(e.reels, []))].filter(Boolean);
      const has = c => ps.some(p => codeIn(p.post_link).toLowerCase() === String(c).toLowerCase());
      // reels the deal already has → pieces marked Posted (reuse an unposted piece first)
      for (const c of posted) { if (has(c)) continue; const live = String(c === e.reel_code ? e.live_on : lives[c] || e.live_on || t).slice(0, 10);
        const free = ps.find(p => p.status !== "posted");
        if (free) { await env.STATS.prepare("UPDATE ideas SET status = 'posted', post_link = ?, post_on = COALESCE(post_on, ?), updated = ? WHERE id = ?").bind(`https://www.instagram.com/reel/${c}/`, live, t, free.id).run(); free.status = "posted"; free.post_link = c; }
        else { await env.STATS.prepare("INSERT INTO ideas (created, updated, text, account, status, link, notes, type, enquiry_id, post_on, product_ids, post_link, origin, slot) VALUES (?, ?, ?, 'shubhkaprateek', 'posted', '', '', '', ?, ?, ?, ?, 'deal', ?)").bind(t, t, `${e.brand} · reel ${ps.length + 1}`, e.id, live, JSON.stringify(pids), `https://www.instagram.com/reel/${c}/`, ps.length).run(); ps.push({ status: "posted", post_link: c }); made++; } }
      // still owed → unposted pieces, at the deal's stage
      if (["confirmed", "product", "live", "shot", "edited"].includes(e.status)) {
        const st = { shot: "shot", edited: "edited", live: "toshoot" }[e.status] || "planned";
        for (let k = ps.length; k < Math.min(20, +n.count || 0); k++) {
          const day = k ? days[k - 1] : e.post_by;
          await env.STATS.prepare("INSERT INTO ideas (created, updated, text, account, status, link, notes, type, enquiry_id, post_on, product_ids, post_link, origin, slot) VALUES (?, ?, ?, 'shubhkaprateek', ?, '', '', '', ?, ?, ?, '', 'deal', ?)").bind(t, t, `${e.brand} · reel ${k + 1}`, st, e.id, /^\d{4}-\d{2}-\d{2}/.test(day || "") ? String(day).slice(0, 10) : null, JSON.stringify(pids), k).run(); made++; }
      }
    }
    return { ...(await load(env, h)), made };
  }
  if (op === "reels.backfill") {
    const { reels } = await S(), have = new Set(reels.map(r => codeOf(r).toLowerCase()));
    const ideas = await readIdeas(env), enqs = (await env.STATS.prepare("SELECT * FROM enquiries WHERE status <> 'declined'").all()).results || [];
    const todo = [], add = (code, products, enquiryId) => { if (code && !have.has(code.toLowerCase())) { have.add(code.toLowerCase()); todo.push({ code, products, enquiryId }); } };
    const J = (v, d) => { try { return JSON.parse(v || "") ?? d; } catch { return d; } };
    for (const i of ideas) if (i.status === "posted") add(((i.post_link || "").match(/\/(?:reel|reels|tv)\/([A-Za-z0-9_-]{5,})/) || [])[1], J(i.product_ids, []));
    for (const e of enqs) { const ids = J(e.product_ids, []); if (e.pitched !== "1") add(e.reel_code, ids); for (const c of [].concat(J(e.reels, []))) add(c, ids); }
    for (const t of todo.slice(0, 15)) try { await run({ op: "reel.save", code: t.code, products: t.products, allowEmpty: true }, env, h); } catch {}
    return { ...(await load(env, h)), backfilled: Math.min(todo.length, 15), left: Math.max(0, todo.length - 15) };
  }
  if (op === "reel.save") {
    const code = (String(a.link || a.code || "").match(h.REEL_RE) || [])[1] || (/^[\w-]{5,}$/.test(a.code || "") ? a.code : "");
    if (!code) throw new Error("That doesn't look like an Instagram reel link");
    const { reels } = await S(); let gotCover = true;
    const ids = [...new Set([].concat(a.products || []).map(Number).filter(Boolean))];
    if (!ids.length && !a.allowEmpty) throw new Error("Pick at least one product for this reel");   // ideas + collabs may add a reel with no products (it's in Reels, not on the public grid)
    let r = reels.find(x => codeOf(x).toLowerCase() === code.toLowerCase());
    const isNew = !r;
    if (isNew) {
      const info = await h.enrichReel(code);
      r = { id: Math.max(0, ...reels.map(x => +x.id || 0)) + 1, reel: `https://www.instagram.com/reel/${code}/`, title: clip(a.title, 200) || info.title || "New reel", products: ids };
      reels.push(r);
      gotCover = false;
      if (info.cover) try { r.cover = await store.putImage(env, `cover-${code}.jpg`, await h.fetchBytes(info.cover)); gotCover = true; } catch {}
    } else {
      if (ids.length || !a.allowEmpty) r.products = ids;   // an idea / collab with no products never wipes a reel's products
      if (a.title) r.title = clip(a.title, 200);
    }
    await store.writeReels(env, reels);
    // the reel is live → its products go live on the website too
    { const { products } = await S(); const shown = products.filter(q => ids.includes(+q.id) && q.hidden); if (shown.length) { shown.forEach(q => delete q.hidden); await store.writeProducts(env, products);
      if (a.enquiryId) await logEvent(env, a.enquiryId, `Now on the website: ${shown.map(q => q.name).join(", ")}`); } }
    if (a.enquiryId) {
      // live date: the one picked in the form, else keep the saved one, else today. A closed (delivered) deal stays closed.
      const liveOn = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(a.liveOn || "") ? a.liveOn : null;   // date, or date + time
      await env.STATS.prepare("UPDATE enquiries SET reel_code = ?, status = CASE WHEN status IN ('delivered', 'closed', 'shot', 'edited') THEN status ELSE 'live' END, live_on = COALESCE(?, live_on, date('now')), updated = ? WHERE id = ?").bind(code, liveOn, now(), a.enquiryId).run();
      await logEvent(env, a.enquiryId, `Reel live: ${code}`);
      await pieceDone(env, a.enquiryId, code, liveOn);
    }
    return { ...(await load(env, h)), cover: gotCover };
  }

  // ---- featured (max 2)
  if (op === "featured") {
    await store.setFeatured(env, a.ids);
    return load(env, h);
  }
  // ---- categories: add / rename / change keywords / delete (a deleted one is also taken off its products)
  // ---- a category's cover photo (the homepage tile): data = the picture, remove = take it off
  if (op === "category.cover") {
    const tree = await store.readCategories(env), c = tree.find(x => x.id === a.id); if (!c) throw new Error("That category is gone");
    if (c.cover) try { await store.deleteImageUrls(env, [c.cover]); } catch {}
    if (a.remove) delete c.cover;
    else { if (!/^data:image\//.test(String(a.data || ""))) throw new Error("Pick a photo"); if (a.data.length > 1.9e6) throw new Error("That photo is too big");
      c.cover = await store.putImage(env, `cat-${c.id}-${Date.now().toString(36)}.jpg`, a.data, "image/jpeg"); }
    await store.writeCategories(env, tree);
    return load(env, h);
  }
  if (op === "categories.save") {
    const clean = (c, top) => {
      const name = clip(c.name, 60).trim(); if (!name) throw new Error("Every category needs a name");
      const id = slugOf(c.id || name); if (!id) throw new Error(`"${name}" needs a name with letters or numbers`);
      const keywords = [...new Set([].concat(c.keywords || []).map(k => clip(k, 40).trim().toLowerCase()).filter(Boolean))];
      const out = { id, name };
      if (top && c.emoji) out.emoji = clip(c.emoji, 8).trim();
      if (top && c.theme) out.theme = true;
      if (top && /^https:\/\//.test(c.cover || "")) out.cover = clip(c.cover, 500);   // its own cover photo (set with category.cover)
      out.keywords = keywords;
      if (top && Array.isArray(c.sub) && c.sub.length) out.sub = c.sub.map(x => clean(x, false));
      return out;
    };
    const tree = [].concat(a.categories || []).map(c => clean(c, true));
    const ids = tree.flatMap(c => [c.id, ...(c.sub || []).map(x => x.id)]);
    const dup = ids.find((x, i) => ids.indexOf(x) !== i); if (dup) throw new Error(`Two categories have the same name: ${dup}`);
    if (!tree.length) throw new Error("Keep at least one category");
    const keep = new Set(ids);
    const { products } = await S(); let changed = 0;
    for (const p of products) { const before = (p.category || []).length; p.category = (p.category || []).filter(id => keep.has(id)); if (p.category.length !== before) changed++; }
    await store.writeCategories(env, tree);
    if (changed) await store.writeProducts(env, products);
    return load(env, h);
  }
  // ---- brands: rename / Instagram + website (page numbers never change)
  // ---- the media kit's content, saved instantly (the pages read it live through GET /kit)
  if (op === "kit.save") {
    const k = a.kit;
    if (!k || typeof k !== "object" || Array.isArray(k)) throw new Error("Nothing to save");
    const { _help, brands, brandCollabs, covers, ...rest } = k;
    if (rest.ugc && typeof rest.ugc === "object") delete rest.ugc._help;
    rest.updated = new Date(Date.now() + 5.5 * 3600e3).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
    const txt = JSON.stringify(rest); if (txt.length > 200000) throw new Error("That's too much text for the media kit");
    // promised commercials stay as promised: a deal with no Agreed price of its own gets its package's price as it was
    // BEFORE this change written into the deal, so new prices only apply to deals made from now on
    const old = await kitFile(env, h), oldPk = [...(old.packages || []), ...(old.privatePackages || []), ...((old.ugc || {}).packages || [])];
    const rows = (await env.STATS.prepare("SELECT id, package, price, payment FROM enquiries WHERE COALESCE(TRIM(price), '') = '' AND COALESCE(payment, '') <> 'Barter'").all()).results || [];
    const freeze = rows.map(e => ({ e, p: oldPk.find(x => x.name === e.package && String(x.price || "").trim()) })).filter(x => x.p);
    if (freeze.length) await env.STATS.batch(freeze.map(({ e, p }) => env.STATS.prepare("UPDATE enquiries SET price = ? WHERE id = ?").bind(p.price, e.id)));
    await store.setSetting(env, "portfolio", rest);
    return load(env, h);
  }
  // ---- content ideas (saved instantly; only the ideas list comes back)
  if (op === "idea.save") {
    await tables(env);
    const i = a.idea || {}, t = now();
    const v = { text: clip(i.text, 2000).trim(), account: clip(i.account, 40), status: ["idea", "planned", "toshoot", "shot", "edited", "posted", "dropped"].includes(i.status) ? i.status : "idea", link: clip(i.link, 500).trim(), notes: clip(i.notes, 4000), type: ["gadget", "emotion", "us"].includes(i.type) ? i.type : "", enquiry_id: +i.enquiry_id || null };
    if (!v.text) throw new Error("Write the idea first");
    // products attached to the idea + the posted reel's link. Posted needs the link; the products go live with the reel.
    const prev = i.id ? await env.STATS.prepare("SELECT * FROM ideas WHERE id = ?").bind(+i.id).first() : null;
    const pids = "product_ids" in i ? [...new Set([].concat(Array.isArray(i.product_ids) ? i.product_ids : (() => { try { return JSON.parse(i.product_ids || "[]"); } catch { return []; } })()).map(Number).filter(Boolean))] : (() => { try { return JSON.parse((prev || {}).product_ids || "[]"); } catch { return []; } })();
    const postLink = "post_link" in i ? clip(i.post_link, 500).trim() : String((prev || {}).post_link || "");
    if (v.status === "posted" && !(postLink.match(h.REEL_RE) || [])[1]) throw new Error("Add the post's Instagram link to mark it posted");
    if (v.status === "posted" && !i.post_on && !(prev || {}).post_on) i.post_on = now().slice(0, 10);
    const postOn = /^\d{4}-\d{2}-\d{2}$/.test(i.post_on || "") ? i.post_on : null;
    if (i.id && "post_on" in i) await env.STATS.prepare("UPDATE ideas SET post_on = ? WHERE id = ?").bind(postOn, +i.id).run();
    if (i.id) await env.STATS.prepare("UPDATE ideas SET updated = ?, text = ?, account = ?, status = ?, link = ?, notes = ?, type = ?, enquiry_id = ?, product_ids = ?, post_link = ? WHERE id = ?").bind(t, v.text, v.account, v.status, v.link, v.notes, v.type, v.enquiry_id, JSON.stringify(pids), postLink, +i.id).run();
    else await env.STATS.prepare("INSERT INTO ideas (created, updated, text, account, status, link, notes, type, enquiry_id, post_on, product_ids, post_link) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(t, t, v.text, v.account, v.status, v.link, v.notes, v.type, v.enquiry_id, postOn, JSON.stringify(pids), postLink).run();
    // a collab's piece: its first post date is the deal's "Post by"; its stage moves the deal's Ongoing stage
    if (v.enquiry_id && prev && +prev.slot === 0 && "post_on" in i) await env.STATS.prepare("UPDATE enquiries SET post_by = ?, updated = ? WHERE id = ?").bind(postOn, t, v.enquiry_id).run();
    if (v.enquiry_id && v.status !== "posted" && (!prev || prev.status !== v.status)) await dealStageFromPieces(env, v.enquiry_id);
    if (v.enquiry_id && v.status === "posted" && (!prev || prev.status !== "posted" || prev.post_link !== postLink)) {
      // posted collab piece → the deal gets the reel too (reel 1, or reel 2, 3…) with its live date
      const e = await getEnquiry(env, v.enquiry_id), code = codeIn(postLink), live = postOn || t.slice(0, 10);
      let more = []; try { more = JSON.parse((e || {}).reels || "[]"); } catch {}
      if (e && code && ![e.reel_code, ...more].some(c => String(c || "").toLowerCase() === code.toLowerCase())) {
        if (!e.reel_code) { await run({ op: "reel.save", code, products: pids.length ? pids : JSON.parse(e.product_ids || "[]"), allowEmpty: true, enquiryId: e.id, liveOn: live }, env, h); }
        else await run({ op: "enquiry.addReel", id: e.id, link: `https://www.instagram.com/reel/${code}/`, liveOn: live }, env, h);
      }
    }
    if (v.status === "posted" && /\/(?:reel|reels|tv)\//i.test(postLink) && (!prev || prev.status !== "posted" || prev.post_link !== postLink || String(prev.product_ids || "[]") !== JSON.stringify(pids))) {
      // posted → the reel goes into Reels with these products, and they go live on the website
      await run({ op: "reel.save", link: postLink, products: pids, allowEmpty: true }, env, h);
      return load(env, h);
    }
    if (pids.length) {
      const { products, reels } = await S(), inReel = new Set(reels.flatMap(r => (r.products || []).map(Number)));
      if (v.status !== "posted") {   // not posted yet → products that aren't on any reel stay off the website until it is
        const hide = products.filter(q => pids.includes(+q.id) && !q.hidden && !inReel.has(+q.id));
        if (hide.length) { hide.forEach(q => q.hidden = true); await store.writeProducts(env, products); return load(env, h); }
      }
    }
    return { ideas: await readIdeas(env) };
  }
  // ---- content calendar: drop an idea or a deal on a day (date "" = back to the "to schedule" tray)
  if (op === "cal.move") {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(a.date || "") ? a.date : null;
    if (a.kind === "idea") { await env.STATS.prepare("UPDATE ideas SET post_on = ?, updated = ? WHERE id = ?").bind(d, now(), +a.id).run();
      const p = await env.STATS.prepare("SELECT enquiry_id, slot FROM ideas WHERE id = ?").bind(+a.id).first();
      if (p && p.enquiry_id && +p.slot === 0) await env.STATS.prepare("UPDATE enquiries SET post_by = ?, updated = ? WHERE id = ?").bind(d, now(), p.enquiry_id).run(); }
    else if (a.kind === "deal") {
      const e = await getEnquiry(env, a.id); if (!e) throw new Error("That deal is gone");
      const slot = Math.max(0, Math.min(19, +a.slot || 0)), tag = slot ? ` for reel ${slot + 1}` : "";
      if (!slot) await env.STATS.prepare("UPDATE enquiries SET post_by = ?, updated = ? WHERE id = ?").bind(d, now(), e.id).run();
      else {   // reel 2, 3… of the same deal: reel_days[slot - 1]
        let days = []; try { days = JSON.parse(e.reel_days || "[]"); } catch {} if (!Array.isArray(days)) days = [];
        while (days.length < slot) days.push(null); days[slot - 1] = d;
        await env.STATS.prepare("UPDATE enquiries SET reel_days = ?, updated = ? WHERE id = ?").bind(JSON.stringify(days), now(), e.id).run();
      }
      await logEvent(env, e.id, d ? `📅 Post date${tag} set to ${d} (calendar)` : `📅 Post date${tag} removed (calendar)`);
    } else throw new Error("Nothing to move");
    return load(env, h);
  }
  // ---- featured-product slots (a planner: the website's Featured is still set with ⭐ on Products)
  if (op === "feat.plan") {
    const iso = v => /^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : "";
    const plan = [].concat(a.plan || []).map(b => ({ id: String(b.id || crypto.randomUUID().slice(0, 8)), product: +b.product || null, slot: +b.slot === 2 ? 2 : 1, from: iso(b.from), to: iso(b.to), deal: +b.deal || null, note: clip(b.note, 200) }))
      .filter(b => b.product && b.from && b.to);
    for (const b of plan) if (b.to < b.from) throw new Error("A booking ends before it starts");
    for (const b of plan) { const clash = plan.find(x => x !== b && x.slot === b.slot && x.from <= b.to && b.from <= x.to); if (clash) throw new Error(`Slot ${b.slot} is already booked ${clash.from} → ${clash.to}`); }
    await store.setSetting(env, "featuredPlan", plan);
    return load(env, h);
  }
  if (op === "idea.delete") { await tables(env); await env.STATS.prepare("DELETE FROM ideas WHERE id = ?").bind(+a.id).run(); return { ideas: await readIdeas(env) }; }
  // a brand's logo: an image link (e.g. their Instagram profile picture) the bot downloads, or the picture itself (data:…); remove: true clears it
  if (op === "brand.logo") {
    const name = String(a.name || "").trim(); if (!name) throw new Error("Which brand?");
    let data = "";
    if (!a.remove) { data = /^data:image\//.test(String(a.data || "")) ? String(a.data) : /^https:\/\//.test(String(a.url || "")) ? await h.fetchBytes(a.url) : "";
      if (!data) throw new Error("Couldn't get that logo"); if (data.length > 1.5e6) throw new Error("That logo is too big"); }
    const url = await store.setBrandLogo(env, name, data);
    return { ...(await load(env, h)), logo: url };
  }
  if (op === "brand.save") { await store.saveBrand(env, String(a.slug || ""), a.brand || {}); return load(env, h); }
  throw new Error("Unknown action: " + op);
}

