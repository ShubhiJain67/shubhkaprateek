// Leads: brands / agencies who messaged us about work (found by the daily Instagram inbox job, 8 PM).
// "✅ Followed up" hides one from Today until they message again; "✖ Not a collab" hides it for good.
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, useGet } from "../api";
import { Act, ByAI, Card, Empty, Loading, Page, fmtDay, fmtTime } from "../ui/ui";

export interface Lead { id: number; thread_key: string; handle: string | null; name: string; folder: string | null; kind: string; priority: number; summary: string | null;
  last_their_at: string | null; last_their_text: string | null; last_our_at: string | null; status: "open" | "followed_up" | "dismissed";
  brand_id: number | null; agency_id: number | null; deal_id: number | null; brand: string | null; agency: string | null; created_by?: string | null }
export const LEAD_KIND: Record<string, string> = { paid: "💰 Paid", barter: "🎁 Barter", collab: "🤝 Collab", ugc: "📹 UGC", pr: "📦 PR", shoutout: "📢 Shoutout", campaign: "📣 Campaign", rate_ask: "💬 Asked rates", other: "✉️ Other" };
const FOLDER: Record<string, string> = { primary: "Primary", general: "General", requests: "Request", hidden: "Hidden request" };

export function LeadRow({ l }: { l: Lead }) {
  return <div className="item" style={{ alignItems: "flex-start" }}>
    <span style={{ minWidth: 0, flex: 1 }}>
      <span className="main-t">{"🔥".repeat(Math.max(0, l.priority - 3))}{l.name}</span> {l.handle && <a className="small" href={`https://www.instagram.com/${l.handle.replace(/^@/, "")}/`} target="_blank" rel="noopener">{l.handle}</a>}
      {" "}<span className="pill">{LEAD_KIND[l.kind] || l.kind}</span>{l.folder && l.folder !== "primary" && <span className="pill">📥 {FOLDER[l.folder]}</span>}<ByAI by={l.created_by} /><br />
      {l.summary && <span className="small">{l.summary}</span>}
      {l.last_their_text && <><br /><span className="sub">“{l.last_their_text.slice(0, 160)}{l.last_their_text.length > 160 ? "…" : ""}”</span></>}<br />
      <span className="sub">{l.last_their_at ? `they wrote ${fmtDay(l.last_their_at)} ${fmtTime(l.last_their_at)}` : ""}
        {l.agency_id && <> · <Link to={`/agencies/${l.agency_id}`}>🏢 {l.agency}</Link></>}{l.brand_id && <> · <Link to={`/brands/${l.brand_id}`}>🏷️ {l.brand}</Link></>}{l.deal_id && <> · <Link to={`/deals/${l.deal_id}`}>🤝 deal</Link></>}</span>
    </span>
    <span className="row" style={{ flexShrink: 0 }}>
      {l.status === "open" ? <><Act className="ok" run={() => api("POST", `/leads/${l.id}/followed-up`)} done="Hidden until they message again">✅ Followed up</Act>
        <Act run={() => api("POST", `/leads/${l.id}/dismiss`)} done="Hidden">✖ Not a collab</Act></>
        : <Act run={() => api("POST", `/leads/${l.id}/reopen`)} done="Back on Today">↺ Reopen</Act>}
    </span>
  </div>;
}

export function Leads() {
  const [tab, setTab] = useState("open"); const { data, error } = useGet<Lead[]>(`/leads?status=${tab}`);
  return <Page title="📩 Leads" sub={<p className="muted small" style={{ margin: 0 }}>Found every day at 8 PM in the Instagram inbox (Primary, General, Requests, Hidden requests) — without opening unread chats.</p>}>
    <div className="tabs">{[["open", "Waiting on us"], ["followed_up", "Followed up"], ["dismissed", "Not a collab"]].map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
    {!data ? <Loading error={error} /> : <Card>{data.length ? <div className="list">{data.map(l => <LeadRow key={l.id} l={l} />)}</div> : <Empty>Nothing here.</Empty>}</Card>}
  </Page>;
}
