// One-time copy from the old database (binding LEGACY, read only) into v2. Safe to re-run until the switch:
// it empties v2 and copies everything again. Ids are kept (product / reel / brand pages keep their URLs).
// Delete this file + the LEGACY binding after the switch.
import { Db, type Env, json, now, slugify } from "./lib/db.ts";
import { AppError } from "./lib/http.ts";
import { igCode, type ConceptStatus } from "./domain/concept-flow.ts";
import { postedAtFromCode } from "./lib/scrape.ts";
import { syncOwedConcepts } from "./modules/deals.ts";

type Row = Record<string, any>;
const OLD_IMG = /^https?:\/\/shubhkaprateek-bot\.[^/]+\/img\//i;
const img = (u: unknown) => { const s = String(u ?? "").trim(); return s ? s.replace(OLD_IMG, "/media/") : null; };
const keyOf = (u: unknown) => { const s = String(u ?? ""); return OLD_IMG.test(s) ? decodeURIComponent(s.replace(OLD_IMG, "")) : null; };
const rupees = (v: unknown) => { const n = parseInt(String(v ?? "").replace(/[^\d]/g, ""), 10); return isFinite(n) && n > 0 ? n : null; };
const day = (v: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(String(v ?? "")) ? String(v).slice(0, 10) : null);
const moment = (v: unknown) => { const s = String(v ?? "").trim(); if (!s) return null; const t = Date.parse(/T\d\d:\d\d$/.test(s) ? s + ":00+05:30" : s); return isNaN(t) ? null : new Date(t).toISOString(); };
const str = (v: unknown) => { const s = String(v ?? "").trim(); return s || null; };

const CONCEPT_STATUS: Record<string, ConceptStatus> = { idea: "idea", planned: "planned", toshoot: "to_shoot", shot: "shot", edited: "in_review", posted: "posted", dropped: "dropped" };
const DEAL_STATUS: Record<string, string> = { new: "new", hold: "hold", confirmed: "confirmed", product: "confirmed", live: "confirmed", shot: "confirmed", edited: "confirmed", delivered: "confirmed", closed: "closed", declined: "declined" };
const DELIV: { k: string; kind: "reel" | "story" | "post" | "other"; label: string; re: RegExp }[] = [
  { k: "reel", kind: "reel", label: "Collaborative reels", re: /collaborative reel/i }, { k: "stories", kind: "story", label: "Instagram stories", re: /instagram stor/i },
  { k: "posts", kind: "post", label: "Instagram posts", re: /instagram post/i }, { k: "mention", kind: "other", label: "Brand mention in the reel", re: /mention in the reel/i },
  { k: "raw", kind: "other", label: "Raw footage (Google Drive)", re: /raw footage/i }, { k: "rights", kind: "other", label: "3-month ad usage rights", re: /usage rights/i },
  { k: "website", kind: "other", label: "Brand on our website", re: /addition on our website/i }, { k: "featured", kind: "other", label: "Featured on website", re: /featured section/i },
  { k: "shoutout", kind: "other", label: "Organic shoutouts in our community", re: /shoutout/i }, { k: "collab", kind: "other", label: "Added brand as collaborator", re: /collaborator/i },
  { k: "links", kind: "other", label: "Links changed to their product", re: /change links/i }, { k: "repush", kind: "other", label: "Repushed as trial reels", re: /trial reels/i },
  { k: "refund", kind: "other", label: "Brand refunds the product", re: /refund/i },
];
type Deliv = { kind: string; qty: number; label: string | null; done: number };
/** "1 Instagram Collaborative Reel", "2 Instagram Stories" → deliverables */
function fromItems(items: string[]): Deliv[] {
  const out: Deliv[] = [];
  for (const t of items) { const d = DELIV.find(x => x.re.test(t)); if (!d) continue; const n = parseInt((t.match(/^\s*(\d+)/) || [])[1] || "1", 10);
    const has = out.find(o => o.label === d.label); if (has) has.qty += n; else out.push({ kind: d.kind, qty: d.kind === "other" ? 1 : n, label: d.kind === "other" ? d.label : null, done: 0 }); }
  return out;
}
function deliverablesOf(e: Row, pkgs: Row[]): Deliv[] {
  const j = json<Row | null>(e.deliverables, null);
  if (j && j.items) {
    const out: Deliv[] = [];
    for (const d of DELIV) { const it = j.items[d.k]; if (!it || !it.on) continue;
      out.push({ kind: d.kind, qty: d.kind === "other" ? 1 : Math.max(1, +it.count || 1), label: d.kind === "other" ? d.label : null, done: it.done ? 1 : 0 }); }
    for (const x of [].concat(j.extra || []) as Row[]) if (x && (x.t || x.text || x.label)) out.push({ kind: "other", qty: 1, label: String(x.t || x.text || x.label).slice(0, 120), done: x.done ? 1 : 0 });
    return out;
  }
  const p = pkgs.find(p => p.name === e.package); return p ? fromItems(p.items || []) : [];
}

export async function migrateLegacy(env: Env, { dryRun = false } = {}) {
  if (!env.LEGACY) throw new AppError("No LEGACY database bound in wrangler.toml");
  const old = new Db(env.LEGACY), db = new Db(env.DB), t = now();
  const all = (sql: string) => old.all<Row>(sql);
  const has = async (table: string) => !!(await old.first("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table));
  const [brands, cats, products, reels, enquiries, ideas, events, agreements, settingsRows, images, hits] = await Promise.all([
    all("SELECT * FROM brands"), all("SELECT * FROM categories"), all("SELECT * FROM products"), all("SELECT * FROM reels"), all("SELECT * FROM enquiries"),
    all("SELECT * FROM ideas"), all("SELECT * FROM events ORDER BY id"), has("agreements").then(h => (h ? all("SELECT * FROM agreements") : [])),
    all("SELECT * FROM settings"), all("SELECT key, type, data, created FROM images"), all("SELECT * FROM hits")]);
  const setting = (k: string, d: any) => json(settingsRows.find(s => s.key === k)?.value, d);
  const portfolio = setting("portfolio", {} as Row);
  const pkgs: Row[] = [...(portfolio.packages || []).map((p: Row) => ({ ...p, audience: "public" })), ...(portfolio.privatePackages || []).map((p: Row) => ({ ...p, audience: "private" })),
    ...((portfolio.ugc || {}).packages || []).map((p: Row) => ({ ...p, audience: "ugc" }))];

  const S: D1PreparedStatement[] = []; const add = (sql: string, ...a: unknown[]) => S.push(db.stmt(sql, ...a));
  const report: Record<string, number | string[]> = {}; const notes: string[] = [];
  const count = (k: string, n = 1) => (report[k] = ((report[k] as number) || 0) + n);

  // media (photos, covers, logos, note files)
  const mediaKeys = new Set<string>();
  for (const i of images) { if (!i.data) continue; mediaKeys.add(i.key); add("INSERT INTO media (key, mime, bytes, data, created_at) VALUES (?, ?, ?, ?, ?)", i.key, i.type || "image/jpeg", Math.floor(String(i.data).length * 0.75), i.data, i.created || t); count("media"); }
  const mkey = (u: unknown) => { const k = keyOf(u); return k && mediaKeys.has(k) ? k : null; };

  // brands
  const brandBySlug = new Map<string, number>(), brandByName = new Map<string, number>();
  for (const b of brands) {
    const cp = json<Row | null>(b.coupon, null);
    add(`INSERT INTO brands (id, slug, name, number, instagram, website, ad_library, landing_url, go_code, logo_key, coupon_code, coupon_offer, coupon_until, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, b.id, b.slug, b.name, str(b.number), str(b.instagram), str(b.website), str(b.ads), str(b.page), str(b.go), mkey(b.logo),
      str(cp?.code), str(cp?.offer), day(cp?.until), b.created || t, b.created || t);
    brandBySlug.set(b.slug, b.id); brandByName.set(String(b.name).toLowerCase().trim(), b.id); count("brands");
  }
  let nextBrand = Math.max(0, ...brands.map(b => +b.id)) + 1;
  const brandFor = (name: string) => { const n = String(name || "").trim() || "Unknown brand", k = n.toLowerCase();
    const hit = brandByName.get(k) ?? brandBySlug.get(slugify(n)); if (hit) return hit;
    const id = nextBrand++; let slug = slugify(n) || `brand-${id}`; while (brandBySlug.has(slug)) slug += "-2";
    add("INSERT INTO brands (id, slug, name, number, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)", id, slug, n, String(90000 + id), t, t);
    brandBySlug.set(slug, id); brandByName.set(k, id); count("brands (made from deals)"); return id; };

  // categories (parents first)
  for (const c of [...cats].sort((a, b) => (a.parent ? 1 : 0) - (b.parent ? 1 : 0))) {
    add("INSERT INTO categories (id, parent_id, position, name, emoji, is_theme, keywords, cover_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      c.id, str(c.parent), +c.pos || 0, c.name, str(c.emoji), c.theme ? 1 : 0, JSON.stringify(json(c.keywords, [])), mkey(c.cover)); count("categories");
  }
  const catIds = new Set(cats.map(c => c.id));

  // products
  const productIds = new Set<number>();
  // hidden only because their content isn't posted yet → v2 works that out itself; hidden for any other reason → stays hidden
  const waiting = new Set(ideas.filter(i => i.status !== "posted" && i.status !== "dropped").flatMap(i => json<number[]>(i.product_ids, []).map(Number)));
  for (const e of enquiries) if (!["closed", "declined", "delivered"].includes(e.status) && !e.reel_code) json<number[]>(e.product_ids, []).forEach(id => waiting.add(+id));
  const linkToProduct = new Map<string, number>();
  for (const p of products) {
    const ex = json<Row>(p.extra, {}), { hidden, coupon, ...rest } = ex;
    add("INSERT INTO products (id, name, brand_id, hidden, coupon_code, coupon_offer, coupon_until, extra, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      p.id, p.name || "Untitled product", p.brand_id && brands.some(b => b.id === p.brand_id) ? p.brand_id : null, hidden && !waiting.has(+p.id) ? 1 : 0, str(coupon?.code), str(coupon?.offer), day(coupon?.until), JSON.stringify(rest), p.created || t, p.updated || t);
    json<Row[]>(p.variants, []).forEach((v, i) => { if (!v.link) return; add("INSERT INTO product_links (product_id, position, label, url, image) VALUES (?, ?, ?, ?, ?)", p.id, i, v.name && v.name !== "Default" ? v.name : null, v.link, img(v.image));
      linkToProduct.set(String(v.link).toLowerCase(), p.id); });
    for (const c of new Set(json<string[]>(p.category, []))) if (catIds.has(c)) add("INSERT INTO product_categories (product_id, category_id) VALUES (?, ?)", p.id, c);
    productIds.add(+p.id); if (hidden && !waiting.has(+p.id)) count("products kept hidden"); count("products");
  }
  const okPids = (l: unknown) => [...new Set(json<number[]>(l, []).map(Number))].filter(id => productIds.has(id));

  // reels (keep ids); concept links are set below
  const reelByCode = new Map<string, number>();
  for (const r of reels) {
    const code = r.code || igCode(r.reel); if (!code || reelByCode.has(code.toLowerCase())) { notes.push(`reel ${r.id}: skipped (no code / duplicate)`); continue; }
    add("INSERT INTO reels (id, kind, ig_code, url, title, cover, posted_at, on_site, extra, created_at, updated_at) VALUES (?, 'reel', ?, ?, ?, ?, ?, 1, ?, ?, ?)",
      r.id, code, `https://www.instagram.com/reel/${code}/`, str(r.title), img(r.cover), postedAtFromCode(code) ?? r.created ?? t, r.extra || "{}", r.created || t, r.updated || t);
    okPids(r.products).forEach((pid, i) => add("INSERT INTO reel_products (reel_id, product_id, position) VALUES (?, ?, ?)", r.id, pid, i));
    reelByCode.set(code.toLowerCase(), r.id); count("reels");
  }
  let nextReel = Math.max(0, ...reels.map(r => +r.id)) + 1;

  // deals + their lists + money
  const dealIds = new Set<number>(), dealBrand = new Map<number, number>(); let pocId = 0;
  for (const e of enquiries) {
    const status = DEAL_STATUS[e.status] || "new", agreedBefore = !!(e.received_on || e.live_on || e.reel_code || e.dispatched_on);
    const fee = e.payment === "Barter" ? null : rupees(e.price), brandId = brandFor(e.brand);
    const type = ["collab", "ugc", "pr", "campaign", "shoutout"].includes(e.deal_type) ? e.deal_type : /ugc/i.test(e.package || "") ? "ugc" : "collab";
    const pitchedReel = e.pitched === "1" && e.reel_code ? reelByCode.get(String(e.reel_code).toLowerCase()) ?? null : null;
    add(`INSERT INTO deals (id, brand_id, status, hold_from, type, source, package, fee, affiliate_pct, requires_approval, needs_product, product_dispatched_at, product_received_at,
        return_product, returned_at, collab_added_at, shoot_by, post_by, payment_due, brief_script, brief_rules, email, instagram, message, notes, show_in_kit, kit_views,
        pitched_reel_id, pitch_stats, created_at, updated_at) VALUES (${Array(31).fill("?").join(", ")})`,
      e.id, brandId, status, status === "hold" ? (agreedBefore ? "confirmed" : "new") : null, type, e.pitched === "1" ? "pitched" : e.source === "us" ? "outbound" : e.source === "brand" ? "inbound" : str(e.source),
      str(e.package), fee, e.affiliate === "1" ? (parseFloat(String(e.affiliate_pct || "").replace(/[^\d.]/g, "")) || 0) : null, 1, e.no_product === "1" ? 0 : 1,
      moment(e.dispatched_on), moment(e.received_on), e.return_product === "1" ? 1 : 0, moment(e.returned_on), moment(e.collab_on), day(e.shoot_by), day(e.post_by), day(e.payment_due),
      str(e.script), str(e.non_negotiables), str(e.email), str(e.instagram), str(e.message), str(e.notes), e.show_kit === "0" ? 0 : 1, str(e.kit_views),
      pitchedReel, str(e.pitch_stats), e.created || t, e.updated || t);
    dealIds.add(+e.id); dealBrand.set(+e.id, brandId); count("deals");
    for (const d of deliverablesOf(e, pkgs)) add("INSERT INTO deal_deliverables (deal_id, kind, qty, label, done) VALUES (?, ?, ?, ?, ?)", e.id, d.kind, d.qty, d.label, d.done);
    for (const c of json<Row[]>(e.contacts, [])) if (c && (c.name || c.phone || c.role)) {   // old per-deal contacts → the brand's POCs, linked to the deal
      const pid = ++pocId; add("INSERT INTO pocs (id, brand_id, name, role, phone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)", pid, brandId, str(c.name) || str(c.phone) || "Contact", str(c.role), str(c.phone), e.created || now(), e.created || now());
      add("INSERT INTO deal_pocs (deal_id, poc_id) VALUES (?, ?)", e.id, pid); }
    // items: the products the brand sends (worth counts in earnings once received)
    let items = json<Row[] | null>(e.deal_items, null);
    if (!items) items = e.no_product === "1" || !(e.product_value || e.product_link) ? [] : [{ name: "", link: e.product_link, value: e.product_value }];
    const pids = okPids(e.product_ids);
    let itemNo = 0;
    for (const it of items) {
      if (!it || !(it.name || it.link || it.value)) continue;
      const pid = linkToProduct.get(String(it.link || "").toLowerCase()) ?? (items.length === 1 && pids.length === 1 ? pids[0] : null);
      const worth = rupees(it.value), itemId = +e.id * 100 + ++itemNo;
      add("INSERT INTO deal_items (id, deal_id, product_id, name, url, worth, affiliate_url) VALUES (?, ?, ?, ?, ?, ?, ?)", itemId, e.id, pid, str(it.name), str(it.link), worth, str(it.aff));
      if (worth && e.received_on && status !== "declined" && status !== "new")
        add(`INSERT INTO earnings (source, deal_id, deal_item_id, brand_id, product_id, amount, label, earned_on, status, received_at, created_at, updated_at) VALUES ('product', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          e.id, itemId, brandId, pid, worth, str(it.name) || "Product", day(e.received_on) || String(e.created).slice(0, 10), e.return_product === "1" ? "cancelled" : "received", moment(e.received_on), t, t), count("earnings: product worth");
    }
    if (fee && (status === "confirmed" || status === "closed" || (status === "hold" && agreedBefore))) {
      const paid = !!e.paid_on || status === "closed";
      add(`INSERT INTO earnings (source, deal_id, brand_id, amount, label, earned_on, due_on, status, received_at, ref, notes, created_at, updated_at) VALUES ('fee', ?, ?, ?, 'Fee', ?, ?, ?, ?, ?, ?, ?, ?)`,
        e.id, brandId, fee, day(e.paid_on) || day(e.live_on) || String(e.created).slice(0, 10), day(e.payment_due), paid ? "received" : "pending", paid ? moment(e.paid_on) || e.updated || t : null,
        str(e.txn_id), str(e.payment_notes), t, t);
      count("earnings: fees");
      if (status === "closed" && !e.paid_on) notes.push(`deal ${e.id} (${e.brand}): closed without a paid date — fee counted as received`);
    }
  }

  // concepts: ideas (keep ids), then reels / stories / posts a deal has that no idea covers
  const conceptOfCode = new Map<string, number>(), postedByDeal = new Map<string, number>(); let nextConcept = Math.max(0, ...ideas.map(i => +i.id)) + 1;
  const pieces = (dealId: number) => ideas.filter(i => +i.enquiry_id === dealId);
  const addConcept = (c: { id: number; deal_id: number | null; kind: string; title: string; idea?: string | null; tag?: string | null; inspiration?: string | null; notes?: string | null;
    status: ConceptStatus; post_on?: string | null; position: number; created?: string; updated?: string; url?: string | null; pids: number[] }) => {
    add(`INSERT INTO concepts (id, deal_id, account, kind, title, idea, tag, inspiration_url, notes, status, post_on, position, created_at, updated_at) VALUES (?, ?, 'shubhkaprateek', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      c.id, c.deal_id, c.kind, c.title.replace(/ · (\p{Ll})/u, (_, ch) => " · " + ch.toUpperCase()).slice(0, 200), c.idea ?? null, c.tag ?? null, c.inspiration ?? null, c.notes ?? null, c.status, c.post_on ?? null, c.position, c.created || t, c.updated || t);
    for (const p of c.pids) add("INSERT OR IGNORE INTO concept_products (concept_id, product_id) VALUES (?, ?)", c.id, p);
    if (c.status === "posted" && c.deal_id) postedByDeal.set(`${c.deal_id}|${c.kind}`, (postedByDeal.get(`${c.deal_id}|${c.kind}`) || 0) + 1);
    if (c.status === "posted" && c.url) {
      const code = igCode(c.url);
      if (code) { let rid = reelByCode.get(code.toLowerCase());
        if (rid == null) { rid = nextReel++; add("INSERT INTO reels (id, kind, ig_code, url, posted_at, on_site, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", rid, c.kind, code,
          `https://www.instagram.com/${c.kind === "post" ? "p" : "reel"}/${code}/`, postedAtFromCode(code) ?? t, c.kind === "reel" ? 1 : 0, t, t); reelByCode.set(code.toLowerCase(), rid);
          c.pids.forEach((p, i) => add("INSERT OR IGNORE INTO reel_products (reel_id, product_id, position) VALUES (?, ?, ?)", rid, p, i)); count("reels (made from content)"); }
        if (!conceptOfCode.has(code.toLowerCase())) { add("UPDATE reels SET concept_id = ?, kind = ? WHERE id = ?", c.id, c.kind, rid); conceptOfCode.set(code.toLowerCase(), c.id); }
        else notes.push(`concept ${c.id} “${c.title.slice(0, 40)}”: same Instagram link as concept ${conceptOfCode.get(code.toLowerCase())} — a duplicate? (no reel of its own)`);
      } else { add("INSERT INTO reels (kind, url, concept_id, posted_at, on_site, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)", c.kind, c.url, c.id, c.post_on ? c.post_on + "T12:00:00.000Z" : t, t, t); count("stories / posts"); }
    } else if (c.status === "posted") notes.push(`concept ${c.id} “${c.title.slice(0, 40)}”: posted, but no link was saved`);
    count("concepts");
  };
  for (const i of ideas) {
    const text = String(i.text || "").trim(), first = text.split("\n")[0].trim(), deal = i.enquiry_id && dealIds.has(+i.enquiry_id) ? +i.enquiry_id : null;
    const url = str(i.post_link), kind = /\/stories\//i.test(url || "") ? "story" : "reel";
    addConcept({ id: +i.id, deal_id: deal, kind, title: first || "Untitled", idea: text !== first ? text : null, tag: str(i.type), inspiration: str(i.link), notes: str(i.notes),
      status: CONCEPT_STATUS[i.status] || "idea", post_on: day(i.post_on), position: i.slot != null && i.slot !== "" ? +i.slot : 0, created: i.created, updated: i.updated, url,
      pids: okPids(i.product_ids).length ? okPids(i.product_ids) : deal ? okPids(enquiries.find(e => +e.id === deal)?.product_ids) : [] });
  }
  for (const e of enquiries) {
    if (e.pitched === "1") continue;
    const brand = String(e.brand || "").trim(), pids = okPids(e.product_ids), lives = json<Row>(e.reel_lives, {});
    const codes = [e.reel_code, ...json<string[]>(e.reels, [])].filter(Boolean).map(String);
    let pos = Math.max(-1, ...pieces(+e.id).map(p => (p.slot != null && p.slot !== "" ? +p.slot : 0)));
    codes.forEach((code, k) => { if (conceptOfCode.has(code.toLowerCase())) return;
      addConcept({ id: nextConcept++, deal_id: +e.id, kind: "reel", title: `${brand} · Reel ${k + 1}`, status: "posted", post_on: day(lives[code]) || day(e.live_on) || day(postedAtFromCode(code)),
        position: ++pos, url: `https://www.instagram.com/reel/${code}/`, pids }); });
    json<Row[]>(e.content_links, []).forEach((c, k) => { if (!c?.link) return; const kind = c.kind === "post" ? "post" : "story";
      addConcept({ id: nextConcept++, deal_id: +e.id, kind, title: `${brand} · ${kind === "post" ? "Post" : "Story"} ${k + 1}`, status: "posted", post_on: day(c.date), position: ++pos, url: c.link, pids: [] }); });
  }

  // deliverables ticked done in the old system but with no link saved → posted concepts, so "delivered" stays true
  for (const e of enquiries) {
    if (e.pitched === "1" || DEAL_STATUS[e.status] === "new" || DEAL_STATUS[e.status] === "declined") continue;
    const brand = String(e.brand || "").trim(), postedOf = (kind: string) => postedByDeal.get(`${e.id}|${kind}`) || 0;
    for (const d of deliverablesOf(e, pkgs)) {
      if (d.kind === "other" || !d.done) continue;
      for (let k = postedOf(d.kind); k < d.qty; k++) {
        const kw = d.kind === "reel" ? "Reel" : d.kind === "post" ? "Post" : "Story";
        add(`INSERT INTO concepts (id, deal_id, account, kind, title, notes, status, position, created_at, updated_at) VALUES (?, ?, 'shubhkaprateek', ?, ?, ?, 'posted', ?, ?, ?)`,
          nextConcept++, e.id, d.kind, `${brand} · ${kw} ${k + 1}`, "Marked done in the old dashboard (no link saved)", 50 + k, t, t);
        count("concepts (ticked done, no link)");
      }
    }
  }

  // history
  for (const ev of events) {
    if (!ev.enquiry_id || !dealIds.has(+ev.enquiry_id)) continue;
    const raw = String(ev.text || ""), note = raw.startsWith("✍️ "), files = json<string[]>(ev.files, []).map(keyOf).filter((k): k is string => !!k && mediaKeys.has(k));
    add("INSERT INTO events (id, entity_type, entity_id, at, kind, text, created_at) VALUES (?, 'deal', ?, ?, ?, ?, ?)", ev.id, ev.enquiry_id, ev.at || t,
      note ? "note" : /^Status →/.test(raw) ? "status" : "system", (note ? raw.slice(3) : raw).slice(0, 500) || "—", ev.at || t);
    for (const k of files) add("INSERT OR IGNORE INTO event_files (event_id, media_key) VALUES (?, ?)", ev.id, k);
    count("history lines");
  }
  for (const a of agreements) if (dealIds.has(+a.enquiry_id))
    add(`INSERT INTO agreements (deal_id, token_hash, token, terms, snapshot, active, signed_name, signed_at, signed_ip, signed_ua, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      a.enquiry_id, a.token_hash, a.token, a.terms, a.snapshot, a.active ? 1 : 0, a.signed_name, a.signed_at, a.signed_ip, a.signed_ua, a.created), count("terms links");

  // media kit, packages, settings, clicks
  pkgs.forEach((p, i) => add("INSERT INTO packages (audience, name, price, items, deliverables, position) VALUES (?, ?, ?, ?, ?, ?)", p.audience, p.name || "Package", str(p.price),
    JSON.stringify(p.items || []), JSON.stringify(fromItems(p.items || []).map(({ done, ...d }) => d)), i)), count("packages", pkgs.length);
  const { packages: _p, privatePackages: _pp, ...kit } = portfolio; if (kit.ugc) { const { packages: _u, ...ugc } = kit.ugc; kit.ugc = ugc; }
  const site = setting("site:file", {} as Row);
  for (const [k, v] of [["mediakit", kit], ["site", site], ["terms_template", setting("agreementTemplate", "")], ["featured", setting("featured", [])]] as const)
    add("INSERT INTO settings (key, value) VALUES (?, ?)", k, JSON.stringify(v));
  for (const h of hits) add("INSERT INTO hits (day, kind, item, src, n) VALUES (?, ?, ?, ?, ?)", h.day, h.kind, h.item, h.src || "", +h.n || 0);
  count("click rows", hits.length);

  if (dryRun) return { dryRun: true, statements: S.length, report, notes };
  // empty v2, then copy (children before parents)
  const wipe = ["hits", "settings", "packages", "event_files", "events", "agreements", "earnings", "reel_products", "trial_reels", "concept_products", "reels", "concepts",
    "deal_pocs", "pocs", "agencies", "deal_items", "deal_deliverables", "deals", "product_categories", "product_links", "products", "categories", "brands", "media"].map(x => db.stmt(`DELETE FROM ${x}`));
  await db.batch(wipe);
  for (let i = 0; i < S.length; i += 80) await db.batch(S.slice(i, i + 80));
  // open deals: one planned concept per reel / post / story still owed
  for (const d of await db.all<{ id: number }>("SELECT id FROM deals WHERE status IN ('confirmed', 'hold') AND pitched_reel_id IS NULL")) count("concepts (still owed, planned)", await syncOwedConcepts(db, d.id));
  return { ok: true, statements: S.length, report, notes };
}
