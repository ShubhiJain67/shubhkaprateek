// Invoices: a draft you edit → "Issue" gives it the next number (e.g. SKP/26-27/004), freezes it and makes the private link
// the brand opens (shubhkaprateek.com/invoice?t=…, with Download PDF). Paid / part paid / overdue follow the deal's fee in Earnings.
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, useGet } from "../api";
import { Act, Card, Empty, KV, Loading, Page, clean, fmtDay, rupees, useToast } from "../ui/ui";

export interface InvoiceLine { id?: number; description: string; qty: number; rate: number }
export interface Invoice {
  id: number; deal_id: number | null; number: string | null; status: "draft" | "issued" | "cancelled"; state: "draft" | "issued" | "part_paid" | "paid" | "overdue" | "cancelled";
  bill_to_type: "brand" | "agency" | "other"; bill_to_name: string; bill_to_attn: string | null; bill_to_address: string | null; bill_to_gstin: string | null; bill_to_email: string | null;
  issue_date: string; due_date: string | null; tds_pct: number | null; notes: string | null; token: string | null; lines: InvoiceLine[];
  subtotal: number; tds: number; payable: number; received: number; cancel_reason: string | null; replaces_id: number | null; issuer: Record<string, any> | null;
  brand_id: number | null; agency_id: number | null; missing: { what: string; where: "me" | "party" | "invoice"; required: boolean }[];
}
export const invoiceUrl = (t: string) => `https://shubhkaprateek.com/invoice?t=${t}`;
export const STATE: Record<Invoice["state"], [string, string]> = { draft: ["📝 Draft", "c-idea"], issued: ["📤 Sent", "c-planned"], part_paid: ["🟡 Part paid", "c-in_review"],
  paid: ["✅ Paid", "c-posted"], overdue: ["⚠ Overdue", "c-dropped"], cancelled: ["✖ Cancelled", "c-dropped"] };
export const InvoicePill = ({ i }: { i: Invoice }) => <span className={`pill ${STATE[i.state][1]}`}>{STATE[i.state][0]}</span>;

export function InvoiceRow({ i }: { i: Invoice }) {
  return <Link to={`/invoices/${i.id}`} className="item"><span><span className="main-t">🧾 {i.number || "Draft"}</span> <span className="sub">· {i.bill_to_name}</span><br />
    <span className="sub">{fmtDay(i.issue_date, true)} · {rupees(i.payable)}{i.received && i.state !== "paid" ? ` · ${rupees(i.received)} received` : ""}{i.due_date && i.status === "issued" && i.state !== "paid" ? ` · due ${fmtDay(i.due_date)}` : ""}</span></span>
    <InvoicePill i={i} /></Link>;
}

export function Invoices() {
  const { data, error } = useGet<Invoice[]>("/invoices"); const [f, setF] = useState("open"); const nav = useNavigate(); const toast = useToast();
  if (!data) return <Loading error={error} />;
  const open = (i: Invoice) => ["issued", "part_paid", "overdue"].includes(i.state);
  const list = data.filter(i => f === "all" || (f === "open" ? open(i) : i.state === f));
  const sum = (fn: (i: Invoice) => boolean) => data.filter(fn).reduce((t, i) => t + i.payable - i.received, 0);
  return <Page title="Invoices" actions={<button className="main" onClick={async () => { try { const i = await api("POST", "/invoices", { bill_to_name: "New client", lines: [] }); nav(`/invoices/${i.id}`); } catch (e: any) { toast("⚠ " + e.message); } }}>+ Blank invoice</button>}
    sub={<p className="muted small" style={{ margin: 0 }}>Tip: open a deal and press <b>🧾 Make invoice</b> — it fills in the brand, fee and what you delivered.</p>}>
    <div className="stats"><div className="stat"><b>{rupees(sum(open))}</b><span>waiting to be paid</span></div><div className="stat"><b>{rupees(sum(i => i.state === "overdue"))}</b><span>overdue</span></div>
      <div className="stat"><b>{data.filter(i => i.state === "draft").length}</b><span>drafts</span></div></div>
    <div className="tabs">{[["open", "Unpaid"], ["draft", "Drafts"], ["paid", "Paid"], ["cancelled", "Cancelled"], ["all", "All"]].map(([k, l]) => <button key={k} className={f === k ? "on" : ""} onClick={() => setF(k)}>{l}</button>)}</div>
    <div className="list">{list.length ? list.map(i => <InvoiceRow key={i.id} i={i} />) : <Empty>Nothing here.</Empty>}</div>
  </Page>;
}

export function InvoicePage() {
  const { id } = useParams(); const { data: i, error } = useGet<Invoice>(`/invoices/${id}`); const nav = useNavigate(); const toast = useToast();
  if (!i) return <Loading error={error} />;
  const copy = () => { navigator.clipboard?.writeText(invoiceUrl(i.token!)); toast("🔗 Link copied"); };
  return <Page title={<>🧾 {i.number || "Draft invoice"} <span className="sub">· {i.bill_to_name}</span></>} back={{ to: "/invoices", label: "Invoices" }} actions={<InvoicePill i={i} />}
    sub={<div className="row">
      {i.status === "draft" && <Act className="ok" disabled={i.missing.some(m => m.required)} title={i.missing.some(m => m.required) ? "Fill in what's missing first" : ""} confirm="Issue it? It gets the next invoice number and can't be edited after." run={() => api("POST", `/invoices/${i.id}/issue`)} done="🧾 Issued — copy the link and send it">🧾 Issue invoice</Act>}
      {i.status === "draft" && <a className="btn" href={`https://shubhkaprateek.com/invoice?draft=${i.id}`} target="_blank" rel="noopener" title="Shows the last saved version — press Save draft first">👀 Preview ↗</a>}
      {i.token && <><a className="btn" href={invoiceUrl(i.token)} target="_blank" rel="noopener">👀 Open / PDF ↗</a><button onClick={copy}>🔗 Copy link</button></>}
      {i.deal_id && <Link className="btn" to={`/deals/${i.deal_id}`}>🤝 The deal{i.state !== "paid" && i.status === "issued" ? " (mark payment there)" : ""}</Link>}
      <span style={{ marginLeft: "auto" }} />
      {i.status !== "draft" && <Act run={async () => { const n = await api("POST", `/invoices/${i.id}/copy`); nav(`/invoices/${n.id}`); }}>Copy as new draft</Act>}
      {i.status === "issued" && <Act className="danger" confirm={`Cancel ${i.number}? Its number stays used; make a new invoice to replace it.`} run={() => api("POST", `/invoices/${i.id}/cancel`, { reason: prompt("Why? (optional)") || undefined })} done="Cancelled">Cancel invoice</Act>}
      {i.status === "draft" && <Act className="danger" confirm="Delete this draft?" run={async () => { await api("DELETE", `/invoices/${i.id}`); nav("/invoices"); }}>Delete draft</Act>}
    </div>}>
    <div className="cols"><div className="stack">
      {i.status === "draft" && <Checklist i={i} />}
      {i.status === "draft" ? <InvoiceForm key={JSON.stringify([i.bill_to_name, i.bill_to_address, i.bill_to_email, i.bill_to_gstin])} i={i} /> : <Card title="Invoice">
        <KV rows={[["Billed to", [i.bill_to_name, i.bill_to_attn && "Attn: " + i.bill_to_attn, i.bill_to_address, i.bill_to_gstin && "GSTIN: " + i.bill_to_gstin, i.bill_to_email].filter(Boolean).join("\n")],
          ["Billed on", fmtDay(i.issue_date, true)], ["Due date", i.due_date && fmtDay(i.due_date, true)], ["Notes", i.notes], ["Cancelled because", i.cancel_reason]]} />
        <Lines i={i} /></Card>}
    </div><div className="stack"><Card title="Money">
      <KV rows={[["Subtotal", rupees(i.subtotal)], ["TDS", i.tds ? `− ${rupees(i.tds)} (${i.tds_pct}%)` : ""], ["Payable", <b>{rupees(i.payable)}</b>], ["Received", i.status === "issued" ? rupees(i.received) : ""]]} />
      {i.status === "issued" && <p className="muted small">Payments are marked on the deal's Money card — this updates by itself.{i.tds ? " If they kept TDS back, the invoice counts as paid once the payable amount arrives." : ""}</p>}
    </Card></div></div>
  </Page>;
}

function Checklist({ i }: { i: Invoice }) {
  const party = i.bill_to_type === "agency" && i.agency_id ? `/agencies/${i.agency_id}` : i.brand_id ? `/brands/${i.brand_id}` : null;
  const fix = (w: string) => w === "me" ? <Link to="/me">Add in My details →</Link> : w === "party" ? (party ? <Link to={party}>Add on the {i.bill_to_type === "agency" ? "agency" : "brand"} page →</Link> : <span className="muted">fill in below</span>) : <span className="muted">fill in below</span>;
  const req = i.missing.filter(m => m.required), rec = i.missing.filter(m => !m.required);
  return <Card title={req.length ? `⚠ Missing before you can issue · ${req.length}` : rec.length ? "✅ Ready to issue — a few nice-to-haves" : "✅ Ready to issue"} tone={req.length ? "warn" : undefined}>
    {i.missing.length ? <div className="list">{[...req, ...rec].map(m => <div key={m.what} className="item"><span>{m.required ? "✖" : "○"} {m.what}{!m.required && <span className="muted small"> · optional</span>}</span><span className="small">{fix(m.where)}</span></div>)}</div>
      : <p className="muted small" style={{ margin: 0 }}>Everything's there. Check the lines below, then press 🧾 Issue invoice at the top.</p>}
    {party && <p className="muted small" style={{ margin: "8px 0 0" }}>Details you save on the {i.bill_to_type === "agency" ? "agency" : "brand"} page fill in here by themselves.</p>}
  </Card>;
}

const Lines = ({ i }: { i: Invoice }) => <table className="table"><thead><tr><th>Description</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>
  {i.lines.map((l, k) => <tr key={k}><td style={{ whiteSpace: "pre-line" }}>{l.description}</td><td>{l.qty}</td><td>{rupees(l.rate)}</td><td><b>{rupees(Math.round(l.qty * l.rate))}</b></td></tr>)}</tbody></table>;

function InvoiceForm({ i }: { i: Invoice }) {
  const toast = useToast(); const [busy, setBusy] = useState(false);
  const [d, setD] = useState<any>({ bill_to_name: i.bill_to_name, bill_to_attn: i.bill_to_attn || "", bill_to_address: i.bill_to_address || "", bill_to_gstin: i.bill_to_gstin || "", bill_to_email: i.bill_to_email || "",
    issue_date: i.issue_date, due_date: i.due_date || "", tds_pct: i.tds_pct ?? "", notes: i.notes || "", lines: i.lines.map(l => ({ description: l.description, qty: String(l.qty), rate: String(l.rate) })) });
  useEffect(() => { if (!d.lines.length) setD((x: any) => ({ ...x, lines: [{ description: "", qty: "1", rate: "" }] })); }, []);
  const f = (k: string) => ({ value: d[k] ?? "", onChange: (e: any) => setD({ ...d, [k]: e.target.value }) });
  const line = (k: number, p: object) => setD({ ...d, lines: d.lines.map((l: any, j: number) => j === k ? { ...l, ...p } : l) });
  const sub = d.lines.reduce((t: number, l: any) => t + Math.round((+l.qty || 0) * (+l.rate || 0)), 0), tds = d.tds_pct ? Math.round(sub * +d.tds_pct / 100) : 0;
  return <Card title="Draft" right={<span className="muted small">Not sent yet — edit anything</span>}>
    <form className="stack" onSubmit={async e => { e.preventDefault(); setBusy(true);
      try { await api("PATCH", `/invoices/${i.id}`, { ...clean({ ...d, lines: undefined }, ["tds_pct"]), lines: d.lines.filter((l: any) => l.description.trim()).map((l: any) => ({ description: l.description.trim(), qty: +l.qty || 1, rate: Math.round(+l.rate || 0) })) }); toast("Saved"); }
      catch (x: any) { toast("⚠ " + x.message); } finally { setBusy(false); } }}>
      <div className="grid2">
        <label className="f">Bill to<input {...f("bill_to_name")} required /></label><label className="f">Attn (person)<input {...f("bill_to_attn")} /></label>
        <label className="f">Their address<small>comes from the brand page — or type it here</small><textarea rows={2} {...f("bill_to_address")} /></label><label className="f">Their GSTIN<small>if they gave one</small><input {...f("bill_to_gstin")} /></label>
        <label className="f">Their email<input {...f("bill_to_email")} type="email" /></label><label className="f">TDS %<small>only if they say they'll deduct (usually 10)</small><input {...f("tds_pct")} inputMode="decimal" placeholder="none" /></label>
        <label className="f">Billed on<small>the due date moves with it</small><input type="date" value={d.issue_date} required onChange={e => { const nv = e.target.value, shift = d.issue_date && nv ? (Date.parse(nv) - Date.parse(d.issue_date)) / 864e5 : 0;
          setD({ ...d, issue_date: nv, due_date: d.due_date && shift ? new Date(Date.parse(d.due_date) + shift * 864e5).toISOString().slice(0, 10) : d.due_date }); }} /></label><label className="f">Due date<input type="date" {...f("due_date")} /></label>
      </div>
      <div><h3>Lines</h3><div className="list">{d.lines.map((l: any, k: number) => <div key={k} className="rowedit" style={{ gridTemplateColumns: "5fr 1fr 2fr 2fr auto" }}>
        <input placeholder="What for" value={l.description} onChange={e => line(k, { description: e.target.value })} /><input placeholder="Qty" inputMode="decimal" value={l.qty} onChange={e => line(k, { qty: e.target.value })} />
        <input placeholder="₹ rate" inputMode="numeric" value={l.rate} onChange={e => line(k, { rate: e.target.value })} /><b className="small">{rupees(Math.round((+l.qty || 0) * (+l.rate || 0)))}</b>
        <button type="button" className="x" onClick={() => setD({ ...d, lines: d.lines.filter((_: any, j: number) => j !== k) })}>✕</button></div>)}</div>
        <button type="button" onClick={() => setD({ ...d, lines: [...d.lines, { description: "", qty: "1", rate: "" }] })}>+ Line</button></div>
      <p className="small" style={{ margin: 0 }}>Subtotal <b>{rupees(sub)}</b>{tds ? <> · TDS − {rupees(tds)}</> : null} · <b>Payable {rupees(sub - tds)}</b></p>
      <label className="f">Notes on the invoice<textarea rows={3} {...f("notes")} /></label>
      <div className="row"><button className="main" disabled={busy}>{busy ? "…" : "Save draft"}</button><span className="muted small">Save, check it with 👀 Preview, then press 🧾 Issue invoice at the top.</span></div>
    </form></Card>;
}

export function MyDetails() {
  const s = useGet<Record<string, any>>("/settings");
  if (!s.data) return <Loading error={s.error} />;
  return <Page title="👤 My details"><InvoiceDetails value={s.data.invoice_profile} /></Page>;
}

/** your details printed on invoices */
export function InvoiceDetails({ value }: { value: Record<string, any> | null }) {
  const [v, setV] = useState<any>({ name: "", address: "", pan: "", gstin: "", email: "", phone: "", prefix: "SKP", upi: "", footer: "", ...(value || {}), bank: { account_name: "", account_number: "", ifsc: "", bank_name: "", branch: "", ...(value?.bank || {}) } });
  const f = (k: string) => ({ value: v[k] ?? "", onChange: (e: any) => setV({ ...v, [k]: e.target.value }) });
  const b = (k: string) => ({ value: v.bank[k] ?? "", onChange: (e: any) => setV({ ...v, bank: { ...v.bank, [k]: e.target.value } }) });
  return <Card title="🧾 Your invoice details" right={<Act className="main" run={() => api("PUT", "/settings/invoice_profile", v)} done="Saved">Save</Act>}>
    <p className="muted small" style={{ margin: 0 }}>Printed on every invoice. Each invoice keeps a copy from the day it's issued, so changing these later doesn't change old invoices.</p>
    <div className="grid2">
      <label className="f">Name on invoices<input {...f("name")} placeholder="Shubhi Jain" /></label><label className="f">PAN<input {...f("pan")} /></label>
      <label className="f">Address<textarea rows={2} {...f("address")} /></label><label className="f">GSTIN<small>leave empty — not registered</small><input {...f("gstin")} /></label>
      <label className="f">Email<input {...f("email")} /></label><label className="f">Phone<input {...f("phone")} /></label>
      <label className="f">Invoice number start<small>{(v.prefix || "INV").toUpperCase()}/26-27/001</small><input {...f("prefix")} /></label><label className="f">UPI ID<input {...f("upi")} /></label>
      <label className="f">Account holder<input {...b("account_name")} /></label><label className="f">Account number<input {...b("account_number")} /></label>
      <label className="f">IFSC<input {...b("ifsc")} /></label><label className="f">Bank + branch<input {...b("bank_name")} placeholder="Bank" /></label>
    </div>
    <label className="f">Footer note<small>e.g. "Payment within 15 days of the invoice date. Thank you!"</small><textarea rows={2} {...f("footer")} /></label>
  </Card>;
}
