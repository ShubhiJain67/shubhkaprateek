import { useState } from "react";
import { ChatHistory } from "./Chats";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, fileToData, media, useGet } from "../api";
import { Act, ByAI, Card, Empty, Ext, KV, Loading, Page, clean, fmtDay, rupees, useDraft, useToast } from "../ui/ui";
import { DealRow } from "./Today";
import { PocsCard } from "./Pocs";
import type { Brand, DealListItem, Earning, Poc, Product, Reel } from "../types";

export function Brands() {
  const { data, error } = useGet<Brand[]>("/brands"); const [q, setQ] = useState(""); const nav = useNavigate(); const toast = useToast();
  if (!data) return <Loading error={error} />;
  const list = data.filter(b => !q || b.name.toLowerCase().includes(q.toLowerCase()));
  return <Page title="Brands" actions={<><input placeholder="Search…" value={q} onChange={e => setQ(e.target.value)} style={{ width: 200 }} />
    <button className="main" onClick={async () => { const name = prompt("Brand name"); if (!name) return; try { const b = await api("POST", "/brands", { name }); nav(`/brands/${b.id}`); } catch (e: any) { toast("⚠ " + e.message); } }}>+ Brand</button></>}>
    <div className="tiles">{list.map(b => <Link key={b.id} to={`/brands/${b.id}`} className="tile brand-tile">
      {b.logo ? <img className="brand-logo" src={media(b.logo)} alt="" /> : <span className="brand-logo none">{b.name.slice(0, 1).toUpperCase()}</span>}
      <b className="tile-name">{b.name}</b>
      {(b.instagram || b.followers) && <span className="tile-sub">{b.instagram}{b.instagram && b.followers ? " · " : ""}{b.followers ? `${b.followers.toLocaleString("en-IN")} followers` : ""}</span>}
      <span className="tile-tags">{b.deals ? <span className="pill">🤝 {b.deals}</span> : null}{b.products ? <span className="pill">🛍 {b.products}</span> : null}{b.coupon ? <span className="pill">🏷️ {b.coupon.code}</span> : null}{b.go_code ? <span className="pill">🔗</span> : null}<ByAI by={b.created_by} /></span>
    </Link>)}</div>
  </Page>;
}

interface BrandView { brand: Brand; pocs: Poc[]; deals: DealListItem[]; products: Product[]; reels: Reel[]; earnings: Earning[]; clicks: Record<string, number>; history: any[] }
export function BrandPage() {
  const { id } = useParams(); const { data: v, error } = useGet<BrandView>(`/views/brands/${id}`); const [edit, setEdit] = useState(false); const nav = useNavigate();
  const all = useGet<Brand[]>(edit ? "/brands" : null);
  if (!v) return <Loading error={error} />;
  const b = v.brand, report = b.number ? `https://shubhkaprateek.com/brand?b=${b.number}` : "";
  return <Page title={<span className="row">{b.logo && <img className="logo-s" style={{ width: 44, height: 44 }} src={media(b.logo)} alt="" />}{b.name}</span>} back={{ to: "/brands", label: "Brands" }}
    actions={<>{report && <a className="btn" href={report} target="_blank" rel="noopener">📊 Their report page ↗</a>}<Link to="/deals/new" className="btn">+ Deal</Link></>}>
    <div className="stats">
      <div className="stat"><b>{rupees(v.earnings.reduce((t, e) => t + e.amount, 0))}</b><span>earned from them</span></div>
      <div className="stat"><b>{v.deals.length}</b><span>deals</span></div><div className="stat"><b>{v.products.length}</b><span>products</span></div>
      <div className="stat"><b>{(v.clicks.buy || 0) + (v.clicks.buy_page || 0)}</b><span>buy clicks</span></div><div className="stat"><b>{v.clicks.go || 0}</b><span>tracked-link clicks</span></div><div className="stat"><b>{v.clicks.coupon || 0}</b><span>codes copied</span></div>
    </div>
    <div className="cols"><div className="stack">
      <Card title="Brand" right={!edit && <button onClick={() => setEdit(true)}>✏️ Edit</button>}>
        {edit ? <BrandForm b={b} onDone={() => setEdit(false)} /> : <KV rows={[["Instagram", b.instagram], ["Website", b.website && <Ext href={b.website} />], ["Tracked link", b.go_code ? `shubhkaprateek.com/go/${b.go_code}` : ""], ["It sends people to", b.target && <Ext href={b.target} />],
          ["Discount code", b.coupon && `${b.coupon.code} · ${b.coupon.offer}${b.coupon.until ? ` · until ${fmtDay(b.coupon.until, true)}` : ""}`], ["Followers", b.followers?.toLocaleString("en-IN")], ["Ad library", b.ad_library && <Ext href={b.ad_library} />], ["Report page number", b.number], ["Notes", b.notes],
          ["📞 Company mobile", b.phone && <a href={`tel:${b.phone.replace(/\s+/g, "")}`}>{b.phone}</a>], ["✉️ Company email", b.email && <a href={`mailto:${b.email}`}>{b.email}</a>],
          ["🧾 Billing name", b.legal_name], ["🧾 Billing address", b.address], ["🧾 GSTIN", b.gstin], ["🧾 Billing email", b.billing_email], ["🧾 Invoices due", b.payment_days != null ? `${b.payment_days} days after the billed-on date` : ""]]} />}
        {!edit && !b.address && <p className="muted small" style={{ margin: "6px 0 0" }}>🧾 No billing details yet — press ✏️ Edit to add their company name, address and GSTIN for invoices.</p>}
        {edit && all.data && <div className="row small"><span className="muted">Duplicate brand?</span><select id="mergeinto" defaultValue="" style={{ width: "auto" }}><option value="">Merge into…</option>{all.data.filter(x => x.id !== b.id).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <Act className="danger" confirm="Move all its deals + products into the chosen brand and delete this one?" run={async () => { const into = +(document.getElementById("mergeinto") as HTMLSelectElement).value; if (!into) throw new Error("Pick a brand"); await api("POST", `/brands/${b.id}/merge`, { into }); nav(`/brands/${into}`); }}>Merge</Act></div>}
      </Card>
      <PocsCard owner={{ brand_id: b.id }} pocs={v.pocs} title="People at the brand" />
      <Card title={`Deals · ${v.deals.length}`}>{v.deals.length ? <div className="list">{v.deals.map(d => <DealRow key={d.id} d={d} />)}</div> : <Empty>No deals yet.</Empty>}</Card>
      <Card title={`Products · ${v.products.length}`}><div className="grid-cards">{v.products.map(p => <Link key={p.id} to={`/products/${p.id}`} className="mini"><img src={media(p.links[0]?.image)} alt="" style={{ aspectRatio: "1", objectFit: "cover", borderRadius: 8 }} /><span>{p.name}</span>{!p.visible && <span className="muted">🙈 not on the site</span>}</Link>)}</div></Card>
      {v.reels.length > 0 && <Card title={`Reels · ${v.reels.length}`}><div className="grid-cards">{v.reels.map(r => <a key={r.id} href={r.url} target="_blank" rel="noopener" className="mini">{r.cover && <img className="cover" src={media(r.cover)} alt="" />}<span>{r.title || r.ig_code}</span></a>)}</div></Card>}
    </div><div className="stack"><ChatHistory q={`brand_id=${b.id}`} entity={`brand:${b.id}`} lines={v.history} /></div></div>
  </Page>;
}

function BrandForm({ b, onDone }: { b: Brand; onDone: () => void }) {
  const { d, f } = useDraft({ name: b.name, instagram: b.instagram || "", website: b.website || "", landing_url: b.landing_url || "", go_code: b.go_code || "", ad_library: b.ad_library || "", followers: b.followers ?? "", coupon_code: b.coupon_code || "", coupon_offer: b.coupon_offer || "", coupon_until: b.coupon_until || "", notes: b.notes || "",
    legal_name: b.legal_name || "", address: b.address || "", gstin: b.gstin || "", billing_email: b.billing_email || "",
    phone: b.phone || "", email: b.email || "", payment_days: b.payment_days ?? "" });
  const toast = useToast();
  return <form className="stack" onSubmit={async e => { e.preventDefault(); try { await api("PATCH", `/brands/${b.id}`, clean(d as any, ["followers", "payment_days"])); toast("Saved"); onDone(); } catch (x: any) { toast("⚠ " + x.message); } }}>
    <div className="grid2"><label className="f">Name<small>use their Instagram name</small><input {...f("name")} required /></label><label className="f">Instagram<input {...f("instagram")} placeholder="@brand" /></label>
      <label className="f">Website<input {...f("website")} /></label><label className="f">Followers<input {...f("followers")} inputMode="numeric" /></label>
      <label className="f">📞 Company mobile<input {...f("phone")} inputMode="tel" /></label><label className="f">✉️ Company email<input {...f("email")} type="email" /></label>
      <label className="f">Tracked link code<small>shubhkaprateek.com/go/…</small><input {...f("go_code")} placeholder="brand-name" /></label><label className="f">It sends people to<small>empty = website, else Instagram</small><input {...f("landing_url")} /></label>
      <label className="f">🏷️ Discount code<input {...f("coupon_code")} placeholder="SKP10" /></label><label className="f">What it gives<input {...f("coupon_offer")} placeholder="10% off" /></label>
      <label className="f">Valid until<input type="date" {...f("coupon_until")} /></label><label className="f">Ad library link<input {...f("ad_library")} /></label></div>
    <label className="f">Notes<textarea rows={2} {...f("notes")} /></label>
    <h3 style={{ margin: "6px 0 0" }}>🧾 Billing details <span className="muted small">(printed on invoices to them)</span></h3>
    <div className="grid2"><label className="f">Company name for invoices<small>e.g. "Legend of Toys Pvt Ltd" — empty = the brand name</small><input {...f("legal_name")} /></label>
      <label className="f">GSTIN<small>if they have one</small><input {...f("gstin")} /></label>
      <label className="f">Billing address<textarea rows={3} {...f("address")} /></label><label className="f">Billing / accounts email<input {...f("billing_email")} type="email" /></label>
      <label className="f">Invoices due after (days)<small>due date = billed-on date + this · empty = 15</small><input {...f("payment_days")} inputMode="numeric" placeholder="15" /></label></div>
    <div className="row"><button className="main">Save</button><button type="button" onClick={onDone}>Cancel</button>
      <label className="btn">🖼 {b.logo ? "Change logo" : "Upload logo"}<input type="file" accept="image/*" hidden onChange={async e => { const fl = e.target.files?.[0]; if (!fl) return; try { await api("POST", `/brands/${b.id}/logo`, { data: await fileToData(fl, { maxSide: 400 }) }); toast("Logo saved"); } catch (x: any) { toast("⚠ " + x.message); } }} /></label>
      {b.logo && <Act run={() => api("POST", `/brands/${b.id}/logo`, { remove: true })} done="Logo removed">Remove logo</Act>}</div>
    <div className="row"><input id="logourl" placeholder="…or paste an image link (e.g. right-click their Instagram picture → Copy image address)" style={{ flex: 1 }} />
      <Act run={async () => { const url = (document.getElementById("logourl") as HTMLInputElement).value.trim(); if (!url) throw new Error("Paste the image link first"); await api("POST", `/brands/${b.id}/logo`, { url }); }} done="Logo saved">Use link</Act></div>
  </form>;
}
