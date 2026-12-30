// Leads: brands / agencies who messaged us about work (found by the daily Instagram inbox job, 8 PM).
// "✅ Followed up" hides one from Today until they message again; "✖ Not a collab" hides it for good.
import { useState } from "react";
import { TYPE } from "../ui/ui";
import { Link } from "react-router-dom";
import { api, useGet } from "../api";
import { Act, ByAI, Card, Empty, Loading, Page, fmtDay, fmtTime } from "../ui/ui";

export interface Lead { id: number; thread_key: string; handle: string | null; name: string; folder: string | null; kind: string; priority: number; summary: string | null;
  last_their_at: string | null; last_their_text: string | null; last_our_at: string | null; status: "open" | "followed_up" | "dismissed";
  brand_id: number | null; agency_id: number | null; deal_id: number | null; brand: string | null; agency: string | null; created_by?: string | null;
  approved_at: string | null; proposal: { agency?: { name: string; instagram?: string | null; website?: string | null; email?: string | null; phone?: string | null; poc?: { name: string; phone?: string | null; email?: string | null; instagram?: string | null } } | null;
    brand?: { name: string; instagram?: string | null; website?: string | null; email?: string | null; phone?: string | null } | null;
    brief?: { type: string; fee?: number | null; deliverables?: { kind: string; qty: number }[] } | null } | null }
export const LEAD_KIND: Record<string, string> = { paid: "💰 Paid", barter: "🎁 Barter", collab: "🤝 Collab", ugc: "📹 UGC", pr: "📦 PR", shoutout: "📢 Shoutout", campaign: "📣 Campaign", rate_ask: "💬 Asked rates", other: "✉️ Other" };
const FOLDER: Record<string, string> = { primary: "Primary", general: "General", requests: "Request", hidden: "Hidden request" };

/** what Approve will create — you check it, change it, then approve */
function Proposal({ l }: { l: Lead }) {
  const p = l.proposal || {}, [edit, setEdit] = useState(false);
  const [v, setV] = useState({ agency: p.agency?.name || "", poc: p.agency?.poc?.name || "", brand: p.brand?.name || "", deal: !!p.brief, type: p.brief?.type || "collab", fee: String(p.brief?.fee ?? ""), reels: String(p.brief?.deliverables?.find(d => d.kind === "reel")?.qty ?? 1) });
  const parts = [p.agency && `🏢 agency ${p.agency.name}${p.agency.poc ? ` (+ 👤 ${p.agency.poc.name})` : ""}`, p.brand && `🏷️ brand ${p.brand.name}${[p.brand.website, p.brand.email, p.brand.phone].some(Boolean) ? " with its contact details" : ""}`,
    p.brief && `🤝 New ${TYPE[p.brief.type] || p.brief.type} deal${p.brief.fee ? ` ₹${p.brief.fee.toLocaleString("en-IN")}` : ""}`].filter(Boolean);
  if (l.approved_at) return null;
  const save = () => api("PATCH", `/leads/${l.id}/proposal`, {
    agency: v.agency.trim() ? { ...(p.agency || {}), name: v.agency.trim(), poc: v.poc.trim() ? { ...(p.agency?.poc || {}), name: v.poc.trim() } : undefined } : null,
    brand: v.brand.trim() ? { ...(p.brand || {}), name: v.brand.trim() } : null,
    brief: v.deal && v.brand.trim() ? { type: v.type, fee: v.fee ? Math.round(+v.fee) : null, deliverables: [{ kind: "reel", qty: Math.max(1, +v.reels || 1) }] } : null }).then(() => setEdit(false));
  return <div className="proposal small">
    {edit ? <div className="stack" style={{ gap: 6 }}>
      <div className="row"><input placeholder="Agency (empty = none)" value={v.agency} onChange={e => setV({ ...v, agency: e.target.value })} /><input placeholder="Agency person" value={v.poc} onChange={e => setV({ ...v, poc: e.target.value })} />
        <input placeholder="Brand (empty = none)" value={v.brand} onChange={e => setV({ ...v, brand: e.target.value })} /></div>
      <div className="row"><label className="check"><input type="checkbox" checked={v.deal} onChange={e => setV({ ...v, deal: e.target.checked })} /> Make a New deal</label>
        {v.deal && <><select value={v.type} onChange={e => setV({ ...v, type: e.target.value })} style={{ width: "auto" }}>{Object.entries(TYPE).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
          <input placeholder="Fee ₹ (empty = barter)" inputMode="numeric" value={v.fee} onChange={e => setV({ ...v, fee: e.target.value })} style={{ width: 150 }} />
          <input inputMode="numeric" value={v.reels} onChange={e => setV({ ...v, reels: e.target.value })} style={{ width: 60 }} title="Reels" /> reels</>}</div>
      <div className="row"><Act className="main" run={save} done="Saved">Save</Act><button type="button" onClick={() => setEdit(false)}>Cancel</button></div></div>
    : <span>{parts.length ? <><b>On approve:</b> {parts.join(" · ")} <button className="ghost" onClick={() => setEdit(true)}>✏️ Change</button></> : <>No brand or agency named yet. <button className="ghost" onClick={() => setEdit(true)}>✏️ Add one if you know it</button></>}</span>}
  </div>;
}

/** 💬 opens the Instagram chat (thread id known) — else 👤 their profile — else a search for the name. Opening a chat marks it seen. */
function chatLink(l: Lead) {
  const tid = /^\d{6,}$/.test(l.thread_key) ? l.thread_key : (l.thread_key.match(/\/direct\/t\/(\d+)/) || [])[1];
  const h = l.handle?.replace(/^@/, "");
  return <span className="small">
    {tid && <a href={`https://www.instagram.com/direct/t/${tid}/`} target="_blank" rel="noopener" title="Opens the chat — it will show as seen">💬 Open chat</a>}
    {tid && h ? " · " : ""}{h && <a href={`https://www.instagram.com/${h}/`} target="_blank" rel="noopener">👤 @{h}</a>}
    {!tid && !h && <a href={`https://www.instagram.com/direct/inbox/`} target="_blank" rel="noopener" title={`Find "${l.name}" in your inbox`}>💬 Find in inbox</a>}
  </span>;
}

function LeadHistory({ id }: { id: number }) {
  const [open, setOpen] = useState(false); const { data } = useGet<{ id: number; at: string; text: string }[]>(open ? `/leads/${id}/history` : null);
  return <div className="small" style={{ marginTop: 4 }}><button className="ghost" onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} History</button>
    {open && (data ? (data.length ? <div className="list" style={{ marginTop: 4 }}>{data.map(h => <div key={h.id} className="sub">{fmtDay(h.at)} {fmtTime(h.at)} · {h.text}</div>)}</div> : <div className="sub">Nothing logged yet.</div>) : <div className="sub">Loading…</div>)}</div>;
}

export function LeadRow({ l }: { l: Lead }) {
  return <div className="item" style={{ alignItems: "flex-start" }}>
    <span style={{ minWidth: 0, flex: 1 }}>
      <span className="main-t">{"🔥".repeat(Math.max(0, l.priority - 3))}{l.name}</span> {chatLink(l)}
      {" "}{l.approved_at ? <span className="pill" style={{ background: "#e6effc", color: "#2b5797" }}>🔄 Update</span> : l.proposal && (l.proposal.agency || l.proposal.brand || l.proposal.brief) ? <span className="pill" style={{ background: "#fde8e4", color: "#a33a2f" }}>🆕 New lead</span> : <span className="pill">💬 Enquiry</span>}
      {" "}<span className="pill">{LEAD_KIND[l.kind] || l.kind}</span>{l.folder && l.folder !== "primary" && <span className="pill">📥 {FOLDER[l.folder]}</span>}<ByAI by={l.created_by} /><br />
      {l.summary && <span className="small">{l.summary}</span>}
      {l.last_their_text && <><br /><span className="sub">“{l.last_their_text.slice(0, 160)}{l.last_their_text.length > 160 ? "…" : ""}”</span></>}<br />
      <span className="sub">{l.last_their_at ? `they wrote ${fmtDay(l.last_their_at)} ${fmtTime(l.last_their_at)}` : ""}
{l.agency_id && <> · <Link to={`/agencies/${l.agency_id}`}>🏢 {l.agency}</Link></>}{l.brand_id && <> · <Link to={`/brands/${l.brand_id}`}>🏷️ {l.brand}</Link></>}{l.deal_id && <> · <Link to={`/deals/${l.deal_id}`}>🤝 deal</Link></>}</span>
      <Proposal l={l} />
      <LeadHistory id={l.id} />
    </span>
    <span className="row" style={{ flexShrink: 0 }}>
      {!l.approved_at && l.status !== "dismissed" && l.proposal && (l.proposal.agency || l.proposal.brand || l.proposal.brief) && <Act className="main" run={() => api("POST", `/leads/${l.id}/approve`)} done="✅ Approved — added to your dashboard">✅ Approve</Act>}
      {l.status === "open" ? <><Act className="ok" run={() => api("POST", `/leads/${l.id}/followed-up`)} done="Hidden until they message again">✅ Followed up</Act>
        <Act run={() => api("POST", `/leads/${l.id}/dismiss`)} done="Hidden">✖ Not a collab</Act></>
        : <Act run={() => api("POST", `/leads/${l.id}/reopen`)} done="Back on Today">↺ Reopen</Act>}
    </span>
  </div>;
}

export function Leads() {
  const [tab, setTab] = useState("open"); const { data, error } = useGet<Lead[]>(`/leads?status=${tab}`);
  const has = (l: Lead) => !!(l.proposal && (l.proposal.agency || l.proposal.brand || l.proposal.brief));
  const fresh = (data || []).filter(l => !l.approved_at && has(l)), updates = (data || []).filter(l => l.approved_at), other = (data || []).filter(l => !l.approved_at && !has(l));
  return <Page title="📩 Leads" sub={<p className="muted small" style={{ margin: 0 }}>Nothing is added to your brands, agencies or deals until you press ✅ Approve. Found every day at 8 PM in the Instagram inbox (Primary, General, Requests, Hidden requests) — without opening unread chats.</p>}>
    <div className="tabs">{[["open", "Waiting on us"], ["followed_up", "Followed up"], ["dismissed", "Not a collab"]].map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
    {!data ? <Loading error={error} /> : <>
      <Card title={`🆕 New leads · ${fresh.length}`}>{fresh.length ? <div className="list">{fresh.map(l => <LeadRow key={l.id} l={l} />)}</div> : <Empty>No new brands or agencies here.</Empty>}</Card>
      <Card title={`🔄 Updates on things already in your dashboard · ${updates.length}`}>{updates.length ? <div className="list">{updates.map(l => <LeadRow key={l.id} l={l} />)}</div> : <Empty>No updates.</Empty>}</Card>
      <Card title={`💬 Other enquiries — no brand named yet · ${other.length}`}>{other.length ? <div className="list">{other.map(l => <LeadRow key={l.id} l={l} />)}</div> : <Empty>None.</Empty>}</Card></>}
  </Page>;
}
