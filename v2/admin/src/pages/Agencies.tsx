// Agencies: they bring us brand deals. Each has its people (POCs) and its deals.
import { useState } from "react";
import { ChatHistory } from "./Chats";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, fileToData, media, useGet } from "../api";
import { Act, ByAI, Card, Empty, Ext, KV, Loading, Page, clean, fmtDay, rupees, useToast } from "../ui/ui";
import { DealRow } from "./Today";
import { PocsCard } from "./Pocs";
import type { Agency, DealListItem, Earning, HistoryLine, Poc } from "../types";

export function Agencies() {
  const { data, error } = useGet<Agency[]>("/agencies"); const nav = useNavigate(); const toast = useToast();
  if (!data) return <Loading error={error} />;
  return <Page title="Agencies" actions={<button className="main" onClick={async () => { const name = prompt("Agency name"); if (!name) return; try { const a = await api("POST", "/agencies", { name }); nav(`/agencies/${a.id}`); } catch (e: any) { toast("⚠ " + e.message); } }}>+ Agency</button>}>
    {data.length ? <div className="tiles">{data.map(a => <Link key={a.id} to={`/agencies/${a.id}`} className="tile brand-tile">
      {a.logo ? <img className="brand-logo" src={media(a.logo)} alt="" /> : <span className="brand-logo none">{a.name.slice(0, 1).toUpperCase()}</span>}<b className="tile-name">{a.name}</b>
      {a.instagram && <span className="tile-sub">{a.instagram}</span>}
      <span className="tile-tags">{a.deals ? <span className="pill">🤝 {a.deals}</span> : null}{a.pocs ? <span className="pill">👤 {a.pocs}</span> : null}<ByAI by={a.created_by} /></span></Link>)}</div>
      : <Empty>No agencies yet. Add one here, or pick "+ New agency" on a deal.</Empty>}
  </Page>;
}

interface AgencyView { agency: Agency; pocs: Poc[]; deals: DealListItem[]; earnings: (Earning & { brand: string | null })[]; cuts: { known: number; total: number }; history: HistoryLine[] }
export function AgencyPage() {
  const { id } = useParams(); const { data: v, error } = useGet<AgencyView>(`/views/agencies/${id}`); const [edit, setEdit] = useState(false); const nav = useNavigate();
  if (!v) return <Loading error={error} />;
  const a = v.agency, sum = (f: (e: Earning) => boolean) => v.earnings.filter(f).reduce((t, e) => t + e.amount, 0);
  return <Page title={<span className="row">{a.logo && <img className="logo-s" style={{ width: 44, height: 44 }} src={media(a.logo)} alt="" />}{a.name}</span>} back={{ to: "/agencies", label: "Agencies" }} actions={<Link to={`/deals/new?agency=${a.id}`} className="btn">+ Deal via {a.name}</Link>}>
    <div className="stats">
      <div className="stat"><b>{v.deals.length}</b><span>deals</span></div>
      <div className="stat"><b>{rupees(sum(e => e.status === "received"))}</b><span>received from these deals</span></div>
      <div className="stat"><b>{rupees(sum(e => e.status === "pending"))}</b><span>still due</span></div>
      <div className="stat"><b>{v.cuts.known ? rupees(v.cuts.total) : "—"}</b><span>agency's cut{v.cuts.known && v.cuts.known < v.deals.length ? ` (told on ${v.cuts.known} of ${v.deals.length})` : ""}</span></div>
    </div>
    <div className="cols"><div className="stack">
      <Card title="Agency" right={!edit && <button onClick={() => setEdit(true)}>✏️ Edit</button>}>
        {edit ? <AgencyForm a={a} onDone={() => setEdit(false)} /> : <KV rows={[["Website", a.website && <Ext href={a.website} />], ["Instagram", a.instagram], ["Notes", a.notes],
          ["📞 Company mobile", a.phone && <a href={`tel:${a.phone.replace(/\s+/g, "")}`}>{a.phone}</a>], ["✉️ Company email", a.email && <a href={`mailto:${a.email}`}>{a.email}</a>], ["🧾 Billing name", a.legal_name], ["🧾 Billing address", a.address], ["🧾 GSTIN", a.gstin], ["🧾 Billing email", a.billing_email], ["🧾 Invoices due", a.payment_days != null ? `${a.payment_days} days after the billed-on date` : ""]]} />}
        {edit && <div className="row"><Act className="danger" confirm={`Delete ${a.name}? Its people go too.`} run={async () => { await api("DELETE", `/agencies/${a.id}`); nav("/agencies"); }}>Delete agency</Act></div>}
      </Card>
      <PocsCard owner={{ agency_id: a.id }} pocs={v.pocs} title="People at the agency" />
      <Card title={`Deals · ${v.deals.length}`}>{v.deals.length ? <div className="list">{v.deals.map(d => <DealRow key={d.id} d={d} />)}</div> : <Empty>No deals through them yet.</Empty>}</Card>
      {v.earnings.length > 0 && <Card title="Money from their deals"><table className="table"><tbody>{v.earnings.map(e => <tr key={e.id}>
        <td><Link to={`/deals/${e.deal_id}`}>{e.brand}</Link> · {e.label || e.source}</td><td><b>{rupees(e.amount)}</b></td>
        <td className="muted small">{e.agency_id ? "paid by agency" : "paid by brand"}</td><td>{e.status === "received" ? `✅ ${fmtDay(e.received_at, true)}` : "⏳ due"}</td></tr>)}</tbody></table></Card>}
    </div><div className="stack"><ChatHistory q={`agency_id=${a.id}`} entity={`agency:${a.id}`} lines={v.history} /></div></div>
  </Page>;
}

function AgencyForm({ a, onDone }: { a: Agency; onDone: () => void }) {
  const [v, setV] = useState({ name: a.name, website: a.website || "", instagram: a.instagram || "", notes: a.notes || "", legal_name: a.legal_name || "", address: a.address || "", gstin: a.gstin || "", billing_email: a.billing_email || "", phone: a.phone || "", email: a.email || "", payment_days: String(a.payment_days ?? "") }); const toast = useToast();
  const f = (k: keyof typeof v) => ({ value: v[k], onChange: (e: any) => setV({ ...v, [k]: e.target.value }) });
  return <form className="stack" onSubmit={async e => { e.preventDefault(); try { await api("PATCH", `/agencies/${a.id}`, clean(v as any, ["payment_days"])); toast("Saved"); onDone(); } catch (x: any) { toast("⚠ " + x.message); } }}>
    <div className="grid2"><label className="f">Name<input {...f("name")} required /></label><label className="f">Website<input {...f("website")} /></label>
      <label className="f">Instagram<input {...f("instagram")} placeholder="@agency" /></label>
      <label className="f">📞 Company mobile<input {...f("phone")} inputMode="tel" /></label><label className="f">✉️ Company email<input {...f("email")} type="email" /></label></div>
    <label className="f">Notes<textarea rows={2} {...f("notes")} placeholder="e.g. usually pays 30 days after posting" /></label>
    <h3 style={{ margin: "6px 0 0" }}>🧾 Billing details <span className="muted small">(for invoices when they pay you)</span></h3>
    <div className="grid2"><label className="f">Company name for invoices<input {...f("legal_name")} /></label><label className="f">GSTIN<input {...f("gstin")} /></label>
      <label className="f">Billing address<textarea rows={3} {...f("address")} /></label><label className="f">Billing / accounts email<input {...f("billing_email")} type="email" /></label>
      <label className="f">Invoices due after (days)<small>due date = billed-on date + this · empty = 15</small><input {...f("payment_days")} inputMode="numeric" placeholder="15" /></label></div>
    <div className="row"><button className="main">Save</button><button type="button" onClick={onDone}>Cancel</button>
      <label className="btn">🖼 {a.logo ? "Change logo" : "Upload logo"}<input type="file" accept="image/*" hidden onChange={async e => { const fl = e.target.files?.[0]; if (!fl) return; try { await api("POST", `/agencies/${a.id}/logo`, { data: await fileToData(fl, { maxSide: 400 }) }); toast("Logo saved"); } catch (x: any) { toast("⚠ " + x.message); } }} /></label>
      {a.logo && <button type="button" onClick={async () => { await api("POST", `/agencies/${a.id}/logo`, { remove: true }); toast("Logo removed"); }}>Remove logo</button>}</div>
    <div className="row"><input id="aglogourl" placeholder="…or paste an image link (e.g. right-click their Instagram picture → Copy image address)" style={{ flex: 1 }} />
      <button type="button" onClick={async () => { const url = (document.getElementById("aglogourl") as HTMLInputElement).value.trim(); if (!url) return toast("Paste the image link first"); try { await api("POST", `/agencies/${a.id}/logo`, { url }); toast("Logo saved"); } catch (x: any) { toast("⚠ " + x.message); } }}>Use link</button></div></form>;
}
