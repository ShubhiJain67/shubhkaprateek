import { useState } from "react";
import { ChatHistory } from "./Chats";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, useGet } from "../api";
import { todayIso, Act, Card, ConceptPill, Empty, Ext, KV, Loading, MOVE_BTN, Owed, Page, StagePill, TYPE, KIND, clean, fmtDay, rupees, useDraft, useToast } from "../ui/ui";
import { DealRow } from "./Today";
import type { Agency, Concept, Contact, DealItem, DealListItem, DealView, Deliverable, Kind, Package, Poc } from "../types";
import { PocLinks } from "./Pocs";
import { InvoiceRow, type Invoice } from "./Invoices";

const TABS: [string, string, (d: DealListItem) => boolean][] = [
  ["active", "Active", d => d.status === "confirmed" && !["delivered", "payment_due"].includes(d.stage.stage)],
  ["new", "New", d => d.status === "new"], ["done", "Delivered · to be paid", d => ["delivered", "payment_due"].includes(d.stage.stage) && d.status === "confirmed"],
  ["hold", "On hold", d => d.status === "hold"], ["closed", "Closed", d => d.status === "closed"], ["declined", "Declined", d => d.status === "declined"], ["all", "All", () => true]];

export function Deals() {
  const { data, error } = useGet<DealListItem[]>("/views/deals");
  const [sp, setSp] = useSearchParams(); const tab = sp.get("tab") || "active", type = sp.get("type") || ""; const [q, setQ] = useState("");
  if (!data) return <Loading error={error} />;
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); v ? n.set(k, v) : n.delete(k); setSp(n); };
  const ofType = (d: DealListItem) => !type || d.type === type;
  const f = TABS.find(t => t[0] === tab)![2], list = data.filter(f).filter(ofType).filter(d => !q || d.brand.toLowerCase().includes(q.toLowerCase()));
  const inTab = data.filter(f);
  return <Page title="Deals" actions={<><input placeholder="Search brands…" value={q} onChange={e => setQ(e.target.value)} style={{ width: 200 }} /><Link to="/deals/new" className="btn main">+ New deal</Link></>}>
    <div className="tabs">{TABS.map(([k, label, fn]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => set("tab", k)}>{label} <span className="muted small">{data.filter(fn).filter(ofType).length}</span></button>)}</div>
    <div className="row chips-row"><span className="muted small">Type:</span>
      <button className={`chip-f${!type ? " on" : ""}`} onClick={() => set("type", "")}>All <span className="muted small">{inTab.length}</span></button>
      {Object.entries(TYPE).map(([k, label]) => <button key={k} className={`chip-f t-${k}${type === k ? " on" : ""}`} onClick={() => set("type", type === k ? "" : k)}>{label} <span className="muted small">{inTab.filter(d => d.type === k).length}</span></button>)}</div>
    <div className="list">{list.length ? list.map(d => <DealRow key={d.id} d={d} />) : <Empty>Nothing here.</Empty>}</div>
  </Page>;
}

// ───────────── the deal form (new + edit)
type Form = Record<string, any> & { deliverables: Deliverable[]; items: DealItem[]; contacts: Contact[]; poc_ids: number[] };
const toForm = (v?: DealView): Form => v ? { ...v.deal, brand: v.brand.name, requires_approval: !!v.deal.requires_approval, needs_product: !!v.deal.needs_product, return_product: !!v.deal.return_product,
  show_in_kit: !!v.deal.show_in_kit, deliverables: v.deliverables, items: v.items, contacts: [], poc_ids: v.pocs.map(p => p.id), agency_id: v.deal.agency_id ?? "", agency_cut: v.deal.agency_cut ?? "",
  product_dispatched_at: v.deal.product_dispatched_at?.slice(0, 10) ?? "", product_received_at: v.deal.product_received_at?.slice(0, 10) ?? "", returned_at: v.deal.returned_at?.slice(0, 10) ?? "", collab_added_at: v.deal.collab_added_at?.slice(0, 10) ?? "" }
  : { brand: "", type: "collab", package: "", fee: "", requires_approval: true, needs_product: true, show_in_kit: true, deliverables: [{ kind: "reel", qty: 1, label: null }], items: [], contacts: [], poc_ids: [], agency_id: "", paid_by: "brand", agency_cut: "" };
const DAY_MOMENTS = ["product_dispatched_at", "product_received_at", "returned_at", "collab_added_at"];
function toBody(f: Form) {
  const { id, brand_id, status, hold_from, created_at, updated_at, pitched_reel_id, pitch_stats, ...rest } = f;
  const b: any = clean(rest, ["fee", "affiliate_pct", "agency_id", "agency_cut"]);
  if (!b.agency_id) { b.agency_id = null; b.paid_by = "brand"; b.agency_cut = null; }
  for (const k of DAY_MOMENTS) if (b[k]) b[k] = new Date(b[k] + "T12:00:00+05:30").toISOString();
  b.items = f.items.filter(i => i.name || i.url || i.worth).map(i => clean(i as any, ["worth"]));
  b.contacts = f.contacts.filter(c => c.name || c.phone || c.email || c.role || c.instagram).map(c => clean(c as any));
  b.deliverables = f.deliverables.map(d => ({ kind: d.kind, qty: Number(d.qty) || 1, label: d.label || null, done: !!d.done, rate: d.rate === "" || d.rate == null ? null : Math.round(+d.rate) || null }));
  return b;
}

function DealForm({ initial, onSave, onCancel, saveLabel }: { initial: Form; onSave: (b: any) => Promise<void>; onCancel?: () => void; saveLabel: string }) {
  const { d, f, patch } = useDraft<Form>(initial); const toast = useToast(); const [busy, setBusy] = useState(false);
  const pk = useGet<Package[]>("/packages"), brands = useGet<{ id: number; name: string }[]>("/brands"), ags = useGet<Agency[]>("/agencies"), allPocs = useGet<Poc[]>("/pocs");
  const brandId = brands.data?.find(b => b.name.trim().toLowerCase() === String(d.brand).trim().toLowerCase())?.id;
  const options = (allPocs.data || []).filter(p => (brandId && p.brand_id === brandId) || (d.agency_id && p.agency_id === +d.agency_id));
  const togglePoc = (id: number) => patch({ poc_ids: d.poc_ids.includes(id) ? d.poc_ids.filter(x => x !== id) : [...d.poc_ids, id] });
  const newAgency = async () => { const name = prompt("Agency name"); if (!name) return; try { const a = await api("POST", "/agencies", { name }); patch({ agency_id: a.id }); } catch (x: any) { toast("⚠ " + x.message); } };
  const list = <K extends "deliverables" | "items" | "contacts">(k: K, i: number, p: object) => patch({ [k]: d[k].map((x: any, j: number) => (j === i ? { ...x, ...p } : x)) } as any);
  const pickPackage = (name: string) => { const p = pk.data?.find(x => x.name === name); patch({ package: name, ...(p && p.deliverables.length ? { deliverables: p.deliverables } : {}), ...(p?.price && !d.fee ? { fee: p.price.replace(/[^\d]/g, "") } : {}) }); };
  const chk = (k: string, label: string) => <label className="check"><input type="checkbox" checked={!!d[k]} onChange={e => patch({ [k]: e.target.checked })} /> {label}</label>;
  return <form className="stack" onSubmit={async e => { e.preventDefault(); if (!d.brand.trim()) return toast("Brand name first"); setBusy(true); try { await onSave(toBody(d)); } catch (x: any) { toast("⚠ " + x.message); } finally { setBusy(false); } }}>
    <div className="grid2">
      <label className="f">Brand<input {...f("brand")} list="brandlist" required /><datalist id="brandlist">{brands.data?.map(b => <option key={b.name} value={b.name} />)}</datalist></label>
      <label className="f">Type<select {...f("type")}>{Object.entries(TYPE).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
      <label className="f">Package<select value={d.package || ""} onChange={e => pickPackage(e.target.value)}><option value="">—</option>{pk.data?.map(p => <option key={p.id} value={p.name}>{p.name}{p.price ? ` · ${p.price}` : ""}</option>)}{d.package && !pk.data?.some(p => p.name === d.package) && <option value={d.package}>{d.package}</option>}</select></label>
      <label className="f">Fee (₹)<small>empty = barter</small><input {...f("fee")} inputMode="numeric" placeholder="e.g. 3000" /></label>
      <label className="f">Affiliate %<small>empty = no affiliate</small><input {...f("affiliate_pct")} inputMode="decimal" /></label>
      <label className="f">Who reached out<select {...f("source")}><option value="">—</option><option value="inbound">They reached out</option><option value="outbound">We reached out</option><option value="mediakit">Media kit form</option><option value="pitched">We pitched a posted reel</option><option value="agency">Agency</option></select></label>
      <label className="f">Agency<small>if it came through one</small><select value={d.agency_id || ""} onChange={e => e.target.value === "new" ? newAgency() : patch({ agency_id: e.target.value, ...(e.target.value ? { source: "agency" } : {}) })}>
        <option value="">— No agency</option>{ags.data?.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}<option value="new">+ New agency…</option></select></label>
      {d.agency_id ? <label className="f">Who pays us<select {...f("paid_by")}><option value="brand">The brand</option><option value="agency">The agency</option></select></label> : null}
      {d.agency_id ? <label className="f">Agency's cut (₹)<small>leave empty if they didn't tell</small><input {...f("agency_cut")} inputMode="numeric" /></label> : null}
      <label className="f">Email<input {...f("email")} type="email" /></label>
      <label className="f">Their Instagram<input {...f("instagram")} placeholder="@brand" /></label>
      <label className="f">Shoot by<input {...f("shoot_by")} type="date" /></label>
      <label className="f">Post by<input {...f("post_by")} type="date" /></label>
      <label className="f">Payment due<input {...f("payment_due")} type="date" /></label>
    </div>
    <div className="row">{chk("requires_approval", "Brand approves before posting")}{chk("needs_product", "They send a product")}{chk("return_product", "Product goes back to them")}{chk("show_in_kit", "Show on the media kit")}</div>
    {d.needs_product && <div className="grid2">
      <label className="f">Product dispatched<input {...f("product_dispatched_at")} type="date" /></label><label className="f">Product received<input {...f("product_received_at")} type="date" /></label>
      {d.return_product && <label className="f">Sent back on<input {...f("returned_at")} type="date" /></label>}<label className="f">Collab added on Instagram<input {...f("collab_added_at")} type="date" /></label>
      {d.show_in_kit && <label className="f">Views to show on the kit<input {...f("kit_views")} placeholder="e.g. 1.2M" /></label>}</div>}

    <div><h3>What's owed <span className="muted small">(₹ per unit is optional — priced items become separate invoice lines)</span></h3><div className="list">{d.deliverables.map((x, i) => <div key={i} className="row">
      <select value={x.kind} onChange={e => list("deliverables", i, { kind: e.target.value })} style={{ width: 140 }}><option value="reel">🎬 Reels</option><option value="post">🖼 Posts</option><option value="story">📱 Stories</option><option value="other">✔ Other</option></select>
      {x.kind === "other" ? <input placeholder="e.g. Raw footage, 3-month usage rights" value={x.label || ""} onChange={e => list("deliverables", i, { label: e.target.value })} style={{ flex: 1 }} /> : <input type="number" min={1} max={30} value={x.qty} onChange={e => list("deliverables", i, { qty: +e.target.value })} style={{ width: 90 }} />}
      {x.kind === "other" && <label className="check"><input type="checkbox" checked={!!x.done} onChange={e => list("deliverables", i, { done: e.target.checked })} /> done</label>}
      <input placeholder={x.kind === "other" ? "₹ charge" : "₹ each"} inputMode="numeric" value={x.rate ?? ""} onChange={e => list("deliverables", i, { rate: e.target.value.replace(/[^\d]/g, "") })} style={{ width: 110 }} />
      {x.rate ? <span className="small muted">= {rupees((x.kind === "other" ? 1 : Number(x.qty) || 1) * +x.rate)}</span> : null}
      <button type="button" className="x" onClick={() => patch({ deliverables: d.deliverables.filter((_, j) => j !== i) })}>✕</button></div>)}</div>
      <div className="row"><button type="button" onClick={() => patch({ deliverables: [...d.deliverables, { kind: "story", qty: 1, label: null }] })}>+ Add</button>
        {(() => { const sum = d.deliverables.reduce((t, x) => t + (x.rate ? (x.kind === "other" ? 1 : Number(x.qty) || 1) * +x.rate : 0), 0); if (!sum) return null;
          return <span className="small">Charges add up to <b>{rupees(sum)}</b>{+d.fee === sum ? " = the fee ✓" : <> · fee is {d.fee ? rupees(+d.fee) : "empty"} <button type="button" className="ghost" onClick={() => patch({ fee: String(sum) })}>Set fee to {rupees(sum)}</button></>}</span>; })()}</div></div>

    {d.needs_product && <div><h3>Products they send <span className="muted small">(worth counts in Earnings once received)</span></h3><div className="list">{d.items.map((x, i) => <div key={i} className="rowedit">
      <input placeholder="Product" value={x.name || ""} onChange={e => list("items", i, { name: e.target.value })} /><input placeholder="Link" value={x.url || ""} onChange={e => list("items", i, { url: e.target.value })} />
      <input placeholder="₹ worth" inputMode="numeric" value={x.worth ?? ""} onChange={e => list("items", i, { worth: e.target.value })} />
      {d.affiliate_pct ? <input placeholder="🔗 Affiliate link" value={x.affiliate_url || ""} onChange={e => list("items", i, { affiliate_url: e.target.value })} /> : <span />}
      <button type="button" className="x" onClick={() => patch({ items: d.items.filter((_, j) => j !== i) })}>✕</button></div>)}</div>
      <button type="button" onClick={() => patch({ items: [...d.items, { product_id: null, name: "", url: "", worth: null, affiliate_url: null }] })}>+ Add product</button></div>}

    <div><h3>POCs on this deal <span className="muted small">(from the brand{d.agency_id ? " and the agency" : ""})</span></h3>
      {options.length ? <div className="list">{options.map(p => <label key={p.id} className="check item" style={{ justifyContent: "flex-start", gap: 8 }}>
        <input type="checkbox" checked={d.poc_ids.includes(p.id)} onChange={() => togglePoc(p.id)} /> <b>{p.name}</b> <span className="muted small">{p.agency_id ? "🏢 agency" : "🏷️ brand"}{p.role ? ` · ${p.role}` : ""}{p.instagram ? ` · ${p.instagram}` : ""}{p.phone ? ` · ${p.phone}` : ""}</span></label>)}</div>
        : <p className="muted small">{brandId ? "No one saved for this brand yet — add them below (they're saved to the brand)." : "New brand — add its people below (they're saved to the brand)."}</p>}
      <div className="list">{d.contacts.map((x, i) => <div key={i} className="rowedit poc">
      <input placeholder="Name" value={x.name || ""} onChange={e => list("contacts", i, { name: e.target.value })} /><input placeholder="Role" value={x.role || ""} onChange={e => list("contacts", i, { role: e.target.value })} />
      <input placeholder="Phone" value={x.phone || ""} onChange={e => list("contacts", i, { phone: e.target.value })} /><input placeholder="Email" value={x.email || ""} onChange={e => list("contacts", i, { email: e.target.value })} /><input placeholder="Instagram (@…)" value={x.instagram || ""} onChange={e => list("contacts", i, { instagram: e.target.value })} />
      <button type="button" className="x" onClick={() => patch({ contacts: d.contacts.filter((_, j) => j !== i) })}>✕</button></div>)}</div>
      <button type="button" onClick={() => patch({ contacts: [...d.contacts, { name: "", role: "", phone: "", email: "", instagram: "" }] })}>+ New brand POC</button>
      {d.agency_id ? <span className="muted small"> · agency people are added on the <Link to={`/agencies/${d.agency_id}`}>agency's page</Link></span> : null}</div>

    <div className="grid2"><label className="f">Brand's script<textarea {...f("brief_script")} rows={5} /></label><label className="f">Brand's must-haves<small>one per line</small><textarea {...f("brief_rules")} rows={5} placeholder={"Show the logo in the first 3 seconds\nTag @brand"} /></label></div>
    <div className="grid2"><label className="f">Their message<textarea {...f("message")} rows={2} /></label><label className="f">Our notes<textarea {...f("notes")} rows={2} /></label></div>
    <div className="row"><button className="main" disabled={busy}>{busy ? "…" : saveLabel}</button>{onCancel && <button type="button" onClick={onCancel}>Cancel</button>}</div>
  </form>;
}

export function NewDeal() {
  const nav = useNavigate(), [sp] = useSearchParams(), ag = sp.get("agency");
  return <Page title="New deal" back={{ to: "/deals", label: "Deals" }}><Card><DealForm initial={{ ...toForm(), ...(ag ? { agency_id: +ag, source: "agency" } : {}) }} saveLabel="Create deal" onSave={async b => { const d = await api("POST", "/deals", b); nav(`/deals/${d.id}`); }} /></Card></Page>;
}

// ───────────── one deal
export function DealPage() {
  const { id } = useParams(); const { data: v, error } = useGet<DealView>(`/views/deals/${id}`); const [edit, setEdit] = useState(false); const nav = useNavigate();
  if (!v) return <Loading error={error} />;
  const d = v.deal, st = v.stage, move = (to: string) => api("POST", `/deals/${d.id}/move`, { to });
  const fee = v.earnings.find(e => e.source === "fee");
  const mail = d.email ? `mailto:${d.email}?subject=${encodeURIComponent("Collab with ShubhKaPrateek — " + v.brand.name)}` : "";
  return <Page title={<><Link to={`/brands/${v.brand.id}`} className="title-link" title="Open the brand">{v.brand.name} ↗</Link> <span className="sub">· {d.package || TYPE[d.type]}</span></>} back={{ to: "/deals", label: "Deals" }}
    actions={<><StagePill st={st} /><Owed st={st} /></>}
    sub={<div className="row">
      {mail && <a className="btn" href={mail}>✉️ Reply by email</a>}
      {d.status === "new" && <Act className="ok" run={() => move("confirmed")} done="✅ Confirmed — content added">✅ Confirm</Act>}
      {d.status === "confirmed" && d.needs_product && !d.product_received_at && <Act run={() => api("POST", `/deals/${d.id}/product-received`, {})} done="📬 Product received">📬 Product received</Act>}
      {d.status === "confirmed" && st.delivered && <Act className="ok" run={() => move("closed")} disabled={fee?.status === "pending"} title={fee?.status === "pending" ? "Mark the payment received first (Money)" : ""} done="🏁 Closed">🏁 Close — all dues cleared</Act>}
      {d.status === "hold" && <Act className="ok" run={() => move(d.hold_from || "new")} done="Back from hold">↺ Back from hold</Act>}
      {(d.status === "closed" || d.status === "declined") && <Act run={() => move(d.status === "closed" ? "confirmed" : "new")} done="Reopened">↺ Reopen</Act>}
      {["new", "confirmed"].includes(d.status) && <Act run={() => move("hold")} done="On hold">⏸ Hold</Act>}
      {["new", "hold"].includes(d.status) && <Act className="danger" run={() => move("declined")} done="Declined">✖ Decline</Act>}
      <span style={{ marginLeft: "auto" }} /><Act className="danger" confirm={`Delete the ${v.brand.name} deal and its content? This can't be undone.`} run={async () => { await api("DELETE", `/deals/${d.id}`); nav("/deals"); }}>Delete</Act>
    </div>}>
    <div className="cols">
      <div className="stack">
        <DealContent v={v} />
        {(d.brief_script || d.brief_rules) && !edit && <Card title="Brief" tone="brief">
          {d.brief_rules && <div><b className="small">Must-haves</b><ul style={{ margin: "4px 0" }}>{d.brief_rules.split(/\n+/).filter(Boolean).map((x, i) => <li key={i}>☐ {x}</li>)}</ul></div>}
          {d.brief_script && <div><b className="small">Script</b><pre className="pre">{d.brief_script}</pre></div>}</Card>}
        <Card title="The deal" right={!edit && <button onClick={() => setEdit(true)}>✏️ Edit</button>}>
          {edit ? <DealForm initial={toForm(v)} saveLabel="Save deal" onCancel={() => setEdit(false)} onSave={async b => { await api("PATCH", `/deals/${d.id}`, b); setEdit(false); }} />
            : <KV rows={[["Type", TYPE[d.type]], ["Package", d.package], ["Fee", d.fee ? rupees(d.fee) : "Barter"], ["Charges", v.deliverables.filter(x => x.rate).map(x => `${x.kind === "other" ? x.label || "Other" : `${x.qty} × ${x.kind}`} · ${rupees(+x.rate!)}${x.kind !== "other" && x.qty > 1 ? " each" : ""}`).join("\n")], ["Affiliate", d.affiliate_pct != null ? `💰 ${d.affiliate_pct}%` : ""],
              ["Brand", <Link to={`/brands/${v.brand.id}`}>🏷️ {v.brand.name} — all deals, money, chats →</Link>],
              ["Agency", v.agency && <><Link to={`/agencies/${v.agency.id}`}>🏢 {v.agency.name}</Link> · {d.paid_by === "agency" ? "they pay us" : "brand pays us"} · cut {d.agency_cut != null ? rupees(d.agency_cut) : "not told"}</>],
              ["Who reached out", d.source], ["Email", d.email && <a href={`mailto:${d.email}`}>{d.email}</a>], ["Instagram", d.instagram], ["Approval", d.requires_approval ? "Brand approves before posting" : "No approval needed"],
              ["Shoot by", d.shoot_by && fmtDay(d.shoot_by, true)], ["Post by", d.post_by && fmtDay(d.post_by, true)], ["Payment due", d.payment_due && fmtDay(d.payment_due, true)],
              ["Product", !d.needs_product ? "No product" : d.product_received_at ? `📬 received ${fmtDay(d.product_received_at, true)}` : d.product_dispatched_at ? `🚚 dispatched ${fmtDay(d.product_dispatched_at)}` : "not received yet"],
              ["Goes back", d.return_product ? (d.returned_at ? `↩ sent back ${fmtDay(d.returned_at)}` : "↩ yes — not sent yet") : ""],
              ["Other deliverables", v.deliverables.filter(x => x.kind === "other").map(x => `${x.done ? "✅" : "☐"} ${x.label}`).join("\n")],
              ["Products they send", v.items.map(i => `${i.name || "Product"}${i.worth ? " · " + rupees(i.worth) : ""}`).join("\n")],
              ["POCs", v.pocs.length ? <div className="stack" style={{ gap: 4 }}>{v.pocs.map(p => <span key={p.id}>👤 <b>{p.name}</b> <span className="muted small">{p.agency_id ? "(agency)" : ""}</span> <PocLinks p={p} /></span>)}</div> : ""], ["Media kit", d.show_in_kit ? `Shown${d.kit_views ? " · ▶ " + d.kit_views : ""}` : "Hidden"],
              ["Their message", d.message], ["Our notes", d.notes]]} />}
        </Card>
        <DealMoney v={v} />
        <DealHandover v={v} />
        <DealInvoices v={v} />
        <DealTerms v={v} />
      </div>
      <div className="stack"><ChatHistory q={`deal_id=${d.id}`} entity={`deal:${d.id}`} lines={v.history} note="Includes everything that happened on its content." /></div>
    </div>
  </Page>;
}

function DealContent({ v }: { v: DealView }) {
  const add = (kind: Kind) => api("POST", "/concepts", { deal_id: v.deal.id, kind, title: `${v.brand.name} · ${KIND[kind].split(" ")[1]} ${v.concepts.filter(c => c.kind === kind).length + 1}` });
  const quick = (c: Concept) => {
    if (c.status === "posted" || c.status === "dropped") return null;
    const order = ["idea", "planned", "to_shoot", "shot", "in_review", "approved"], at = order.indexOf(c.status);
    const next = (c.kind === "story" ? [] : v.deal.requires_approval ? ["shot", "in_review", "approved"] : ["shot"]).filter(s => order.indexOf(s) > at)[0];
    return <>{next && <Act run={() => api("POST", `/concepts/${c.id}/move`, { to: next })} done={MOVE_BTN[next as keyof typeof MOVE_BTN]}>{MOVE_BTN[next as keyof typeof MOVE_BTN]}</Act>}<Link to={`/content/${c.id}?post=1`} className="btn">✅ Posted…</Link></>;
  };
  return <Card title={<>Content <span className="muted small">{v.concepts.filter(c => c.status === "posted").length} / {v.concepts.filter(c => c.status !== "dropped").length} posted</span></>}
    right={<div className="row"><Act run={() => add("reel")}>+ Reel</Act><Act run={() => add("post")}>+ Post</Act><Act run={() => add("story")}>+ Story</Act></div>}>
    {v.concepts.length ? <div className="list">{v.concepts.map(c => <div key={c.id} className="item">
      <Link to={`/content/${c.id}`} style={{ color: "inherit", textDecoration: "none", flex: 1, minWidth: 0 }}><span className="main-t">{KIND[c.kind].split(" ")[0]} {c.title.replace(/^.*? · /, "")}</span><br />
        <span className="sub">{c.post_on ? `📅 ${c.status === "posted" ? "posted" : "post"} ${fmtDay(c.post_on)}` : "no date"}{c.reel_url ? " · " : ""}{c.reel_url && <Ext href={c.reel_url}>Instagram ↗</Ext>}</span></Link>
      <span className="row">{quick(c)}<ConceptPill s={c.status} /></span></div>)}</div>
      : <Empty>Nothing yet. Confirming the deal adds one piece per owed reel / post / story.</Empty>}
  </Card>;
}

function DealMoney({ v }: { v: DealView }) {
  const [aff, setAff] = useState({ amount: "", label: "Affiliate commission" });
  const lines = v.earnings.filter(e => e.status !== "cancelled");
  const fees = lines.filter(e => e.source === "fee"), paid = fees.filter(e => e.status === "received").reduce((t, e) => t + e.amount, 0), due = fees.filter(e => e.status === "pending").reduce((t, e) => t + e.amount, 0);
  return <Card title={<>Money <span className="muted small">{rupees(lines.reduce((t, e) => t + e.amount, 0))}</span></>}
    right={v.deal.fee ? <span className="small">💼 Fee {rupees(v.deal.fee)} · <b style={{ color: "var(--ok)" }}>{rupees(paid)} received</b>{due ? <> · <b style={{ color: "var(--accent-ink)" }}>{rupees(due)} due</b></> : null}</span> : null}>
    {lines.length ? <table className="table"><tbody>{lines.map(e => <tr key={e.id}>
      <td>{e.source === "fee" ? `💼 ${e.label || "Fee"}` : e.source === "product" ? `📦 ${e.label}` : `💰 ${e.label || e.source}`}</td><td><b>{rupees(e.amount)}</b></td>
      <td>{e.status === "received" ? <span className="muted">✅ {fmtDay(e.received_at, true)}{e.ref ? ` · ${e.ref}` : ""} {e.source !== "product" && <Act className="x" confirm="Undo this payment?" run={() => api("POST", `/earnings/${e.id}/unreceive`, {})} done="Undone">↩</Act>}</span>
        : <ReceiveForm id={e.id} due={e.amount} />}</td></tr>)}</tbody></table>
      : <p className="muted">{v.deal.fee ? "The fee shows here once the deal is confirmed." : "Barter — product worth shows here once it's received."}</p>}
    {v.deal.affiliate_pct != null && <div className="row"><input placeholder="Affiliate amount ₹" inputMode="numeric" value={aff.amount} onChange={e => setAff({ ...aff, amount: e.target.value })} style={{ width: 160 }} />
      <input value={aff.label} onChange={e => setAff({ ...aff, label: e.target.value })} style={{ flex: 1 }} />
      <Act run={async () => { await api("POST", "/earnings", { source: "affiliate", amount: Number(aff.amount.replace(/[^\d]/g, "")) || 0, label: aff.label, earned_on: new Date().toISOString().slice(0, 10), deal_id: v.deal.id }); setAff({ ...aff, amount: "" }); }} done="Added">+ Affiliate</Act></div>}
  </Card>;
}
/** received: the full amount, or part of it (the rest stays due) */
function ReceiveForm({ id, due }: { id: number; due: number }) {
  const [amt, setAmt] = useState(String(due)), [ref, setRef] = useState(""), [day, setDay] = useState(new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10));
  const n = Number(amt.replace(/[^\d]/g, "")) || 0;
  return <span className="row" style={{ gap: 6 }}>
    <input inputMode="numeric" value={amt} onChange={e => setAmt(e.target.value)} style={{ width: 100 }} title="Amount received — less than due = part payment" />
    <input type="date" value={day} onChange={e => setDay(e.target.value)} style={{ width: 140 }} />
    <input placeholder="UPI / bank ref" value={ref} onChange={e => setRef(e.target.value)} style={{ width: 130 }} />
    <Act className="ok" disabled={!n || n > due} run={() => api("POST", `/earnings/${id}/receive`, { amount: n, ref: ref || null, at: new Date(day + "T12:00:00+05:30").toISOString() })}
      done={n < due ? `💸 Part payment saved — ${rupees(due - n)} still due` : "💸 Payment received"}>{n && n < due ? "Received part" : "Received"}</Act></span>;
}

const VIA: Record<string, string> = { drive: "📁 Google Drive", whatsapp: "💬 WhatsApp", email: "✉️ Email", instagram: "📸 Instagram", not_required: "🚫 Not needed" };
/** how the brand gets the content files for their own use */
function DealHandover({ v }: { v: DealView }) {
  const d = v.deal, toast = useToast(); const [edit, setEdit] = useState(!d.handover_via);
  const [via, setVia] = useState(d.handover_via || ""), [url, setUrl] = useState(d.handover_url || ""), [at, setAt] = useState(d.handover_at || todayIso());
  const save = async (to: string) => {
    if (to === "drive" && !/^https?:\/\//.test(url.trim())) return toast("Paste the Google Drive link first");
    await api("PATCH", `/deals/${d.id}`, { handover_via: to, handover_url: to === "drive" ? url.trim() : null, handover_at: to === "not_required" ? null : at || null }); setEdit(false);
  };
  const delivered = v.stage.delivered || d.status === "closed";
  return <Card title="📤 Content files for the brand" tone={delivered && !d.handover_via ? "warn" : undefined} right={!edit && <button onClick={() => setEdit(true)}>✏️ Change</button>}>
    {!edit && d.handover_via ? <p style={{ margin: 0 }}>{VIA[d.handover_via]}{d.handover_url && <> · <Ext href={d.handover_url}>Open folder ↗</Ext> <button className="ghost" onClick={() => { navigator.clipboard?.writeText(d.handover_url!); toast("🔗 Copied"); }}>Copy link</button></>}
      {d.handover_at && d.handover_via !== "not_required" ? <span className="muted small"> · shared {fmtDay(d.handover_at, true)}</span> : null}</p>
    : <div className="stack">
      {delivered && !d.handover_via && <p className="small" style={{ margin: 0 }}>Content is posted — have you shared the files with them?</p>}
      <div className="row">{Object.entries(VIA).map(([k, label]) => <button key={k} type="button" className={via === k ? "main" : ""} onClick={() => { setVia(k); if (k !== "drive") save(k).catch(x => toast("⚠ " + x.message)); }}>{label}</button>)}</div>
      {via === "drive" && <div className="row"><input placeholder="Paste the Google Drive folder link" value={url} onChange={e => setUrl(e.target.value)} style={{ flex: 1, minWidth: 220 }} />
        <input type="date" value={at} onChange={e => setAt(e.target.value)} style={{ width: 160 }} /><Act className="main" run={() => save("drive")} done="Saved">Save</Act></div>}
      {via && via !== "drive" && via !== "not_required" && <div className="row small"><span className="muted">Shared on</span><input type="date" value={at} onChange={e => setAt(e.target.value)} style={{ width: 160 }} /><Act run={() => save(via)} done="Saved">Update date</Act></div>}
      {d.handover_via && <button type="button" className="ghost" onClick={() => setEdit(false)}>Cancel</button>}
    </div>}
  </Card>;
}

function DealInvoices({ v }: { v: DealView }) {
  const nav = useNavigate(), list = (v as any).invoices as Invoice[];
  return <Card title={`Invoices${list.length ? ` · ${list.length}` : ""}`} right={<Act run={async () => { const i = await api("POST", `/invoices/from-deal/${v.deal.id}`); nav(`/invoices/${i.id}`); }} done="📝 Draft made — it shows what's missing">🧾 Generate invoice</Act>}>
    {list.length ? <div className="list">{list.map(i => <InvoiceRow key={i.id} i={i} />)}</div>
      : <p className="muted small">Fills in {v.deal.paid_by === "agency" && v.agency ? v.agency.name : v.brand.name}, the fee and what you delivered as a draft, and lists anything missing before you issue it.</p>}
  </Card>;
}

function DealTerms({ v }: { v: DealView }) {
  const toast = useToast(); const [link, setLink] = useState("");
  const active = v.agreements.find(a => a.active);
  const url = (t: string) => `https://shubhkaprateek.com/terms?t=${t}`;
  return <Card title="Terms" right={<Act run={async () => { const r = await api("POST", `/agreements/deal/${v.deal.id}`, {}); setLink(r.url); await navigator.clipboard?.writeText(r.url).catch(() => {}); }} done="🔗 Link made + copied">{active ? "New link" : "Make terms link"}</Act>}>
    {v.agreements.length ? v.agreements.map(a => <p key={a.id} className="small" style={{ margin: 0 }}>{a.signed_at ? `✅ Signed by ${a.signed_name} · ${fmtDay(a.signed_at, true)}` : a.active ? <>🕓 Sent {fmtDay(a.created_at)} — not signed yet · <button className="ghost" onClick={() => { navigator.clipboard?.writeText(url(a.token)); toast("Copied"); }}>Copy link</button></> : `Expired link (${fmtDay(a.created_at)})`}</p>)
      : <p className="muted small">Uses the terms template from Settings, filled in from this deal.</p>}
    {link && <p className="small"><Ext href={link} /></p>}
  </Card>;
}

