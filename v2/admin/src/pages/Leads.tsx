// Conversations: every brand / agency chat, recorded as steps of intent (asked rates → sent rates → agreed), found by the inbox job (7:34 AM / PM) or added by hand.
// Reply needed = they wrote last · Follow up = we wrote last, no answer for 3 days (again at 7) · Approve / Convert moves it into brands / deals, chat included.
import { useState } from "react";
import { TYPE } from "../ui/ui";
import { Link, useLocation } from "react-router-dom";
import { api, useGet } from "../api";
import { Act, ByAI, Card, Empty, Loading, Page, fmtDay, fmtTime, nowLocal } from "../ui/ui";

export interface Lead { id: number; thread_key: string; handle: string | null; name: string; folder: string | null; kind: string; priority: number; summary: string | null;
  last_their_at: string | null; last_their_text: string | null; last_our_at: string | null; status: "open" | "followed_up" | "dismissed";
  brand_id: number | null; agency_id: number | null; deal_id: number | null; brand: string | null; agency: string | null; created_by?: string | null; platform?: string;
  stage: "lead" | "converted" | "declined" | "not_relevant"; ball: "reply_needed" | "follow_up_due" | "waiting" | "none"; days: number; reminder: number; agreed: boolean; ready_to_convert: boolean; steps_count: number;
  facts: { fee: number | null; deliverables: { kind: string; qty: number }[] | null; deadline: string | null; product: boolean };
  last_step: { at: string; side: "them" | "us" | "note"; intent: string; summary: string; preview: boolean } | null;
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

export const INTENT: Record<string, string> = { enquiry: "👋 Enquiry", brief: "📝 Brief shared", rates_asked: "❓ Asked rates", rates_sent: "💸 Sent rates", counter: "↔️ Counter-offer", agreed: "🤝 Agreed",
  details: "📇 Details shared", product_shipped: "📦 Product shipped", content_sent: "🎬 Content sent", feedback: "💬 Feedback", payment: "💰 Payment", follow_up: "🔁 Follow-up", declined: "🚫 Declined", other: "✉️ Message" };
const SIDE: Record<string, string> = { them: "They", us: "We", note: "Note" };
const CHANNEL: Record<string, string> = { instagram: "Instagram", whatsapp: "WhatsApp", email: "Email", call: "Call", other: "Other" };
export interface Step { id: number; lead_id: number; at: string; side: "them" | "us" | "note"; intent: string; summary: string; fee: number | null; deliverables: { kind: string; qty: number }[] | null;
  deadline: string | null; product: number | null; channel: string; preview: number; hidden: number; created_by: string | null; lead_name?: string }
const ago = (d: number) => d <= 0 ? "today" : d === 1 ? "1 day ago" : `${d} days ago`;
const dels = (d?: { kind: string; qty: number }[] | null) => (d || []).map(x => `${x.qty} ${x.qty > 1 ? (x.kind === "story" ? "stories" : x.kind + "s") : x.kind}`).join(" + ");

/** whose turn it is */
export function BallPill({ l }: { l: Lead }) {
  if (l.ball === "reply_needed") return <span className="pill ball-r">🔴 Reply needed · {ago(l.days)}</span>;
  if (l.ball === "follow_up_due") return <span className="pill ball-f">🟡 {l.reminder > 1 ? "Follow up again" : "Follow up"} · no answer {l.days}d</span>;
  if (l.ball === "waiting") return <span className="pill ball-w">⏳ Waiting on them · {ago(l.days)}</span>;
  return null;
}
const StagePill = ({ l }: { l: Lead }) => l.stage === "converted" ? <span className="pill" style={{ background: "#e3f4ea", color: "#1f7a4c" }}>✅ In dashboard</span>
  : l.stage === "declined" ? <span className="pill">❌ Declined</span> : l.stage === "not_relevant" ? <span className="pill">💤 Not relevant</span>
  : l.proposal && (l.proposal.agency || l.proposal.brand || l.proposal.brief) ? <span className="pill" style={{ background: "#fde8e4", color: "#a33a2f" }}>🆕 New lead</span> : <span className="pill">💬 Enquiry</span>;

export function Facts({ f }: { f?: Lead["facts"] }) {
  if (!f || (f.fee == null && !f.deliverables?.length && !f.deadline && !f.product)) return null;
  return <div className="facts">{f.fee != null && <span>₹{f.fee.toLocaleString("en-IN")}</span>}{f.deliverables?.length ? <span>🎬 {dels(f.deliverables)}</span> : null}
    {f.deadline && <span>📅 by {fmtDay(f.deadline)}</span>}{f.product && <span>📦 product</span>}</div>;
}

/** the conversation, newest first — each step is one thing that was asked / offered / agreed */
export function StepList({ steps, showLead }: { steps: Step[]; showLead?: boolean }) {
  if (!steps.length) return <p className="muted small">No conversation recorded yet.</p>;
  return <div className="steps">{steps.map(s => <div key={s.id} className={`step s-${s.side}${s.preview ? " prev" : ""}`}>
    <div className="d">{fmtDay(s.at)}<small>{fmtTime(s.at)}</small></div>
    <div className="b"><div><b className="who">{SIDE[s.side]}</b> <b className="it">{INTENT[s.intent] || s.intent}</b>{s.channel !== "instagram" && <i className="sub"> · {CHANNEL[s.channel]}</i>}
      {showLead && s.lead_name && <i className="sub"> · {s.lead_name}</i>}{s.created_by === "job" || s.created_by === "claude" ? <i className="by-ai" title={s.created_by === "job" ? "Added by the inbox job" : "Added by Claude"}> 🤖</i> : null}</div>
      <div>{s.summary}{s.preview ? <i className="sub"> (only the inbox preview — chat not read yet)</i> : null}</div>
      <Facts f={{ fee: s.fee, deliverables: s.deliverables, deadline: s.deadline, product: !!s.product }} /></div>
  </div>)}</div>;
}

/** add a step by hand: something said on WhatsApp / email / a call, or a note */
function AddStep({ id }: { id: number }) {
  const [v, setV] = useState({ side: "them", intent: "other", summary: "", channel: "whatsapp", at: nowLocal(), fee: "", deadline: "", product: false });
  const save = () => api("POST", `/leads/${id}/steps`, { steps: [{ side: v.side, intent: v.side === "note" ? "other" : v.intent, summary: v.summary.trim(), channel: v.channel,
    at: new Date(v.at + ":00+05:30").toISOString(), fee: v.fee ? Math.round(+v.fee) : null, deadline: v.deadline || null, product: v.product || null }] })
    .then(() => setV({ ...v, summary: "", fee: "", deadline: "", product: false }));
  return <div className="stack add-step" style={{ gap: 6 }}>
    <div className="row"><select value={v.side} onChange={e => setV({ ...v, side: e.target.value })} style={{ width: "auto" }}><option value="them">They said</option><option value="us">We said</option><option value="note">Note</option></select>
      {v.side !== "note" && <select value={v.intent} onChange={e => setV({ ...v, intent: e.target.value })} style={{ width: "auto" }}>{Object.entries(INTENT).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>}
      <select value={v.channel} onChange={e => setV({ ...v, channel: e.target.value })} style={{ width: "auto" }}>{Object.entries(CHANNEL).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
      <input type="datetime-local" value={v.at} onChange={e => setV({ ...v, at: e.target.value })} style={{ width: "auto" }} /></div>
    <input placeholder="What was said — e.g. They asked for 1 reel + 2 stories by 15 Jan" value={v.summary} maxLength={400} onChange={e => setV({ ...v, summary: e.target.value })} />
    <div className="row"><input placeholder="₹ amount (optional)" inputMode="numeric" value={v.fee} onChange={e => setV({ ...v, fee: e.target.value })} style={{ width: 160 }} />
      <label className="small">by <input type="date" value={v.deadline} onChange={e => setV({ ...v, deadline: e.target.value })} style={{ width: "auto" }} /></label>
      <label className="check"><input type="checkbox" checked={v.product} onChange={e => setV({ ...v, product: e.target.checked })} /> product involved</label>
      <Act className="main" run={save} disabled={!v.summary.trim()} done="✍️ Added to the conversation">+ Add</Act></div>
  </div>;
}

function Conversation({ id }: { id: number }) {
  const { data } = useGet<Step[]>(`/leads/${id}/steps`), [add, setAdd] = useState(false);
  return <div className="convo">{data ? <StepList steps={data} /> : <p className="sub">Loading…</p>}
    <button className="ghost small" onClick={() => setAdd(!add)}>{add ? "▾" : "▸"} Add a step / note (WhatsApp, email, call…)</button>{add && <AddStep id={id} />}</div>;
}

export function LeadRow({ l, open: start = false }: { l: Lead; open?: boolean }) {
  const [open, setOpen] = useState(start), canApprove = !l.approved_at && l.stage === "lead" && (l.ready_to_convert || !!(l.proposal && (l.proposal.agency || l.proposal.brand || l.proposal.brief)));
  const closed = l.stage === "declined" || l.stage === "not_relevant";
  return <div className="item lead">
    <div className="lead-body">
      <span className="main-t">{"🔥".repeat(Math.max(0, l.priority - 3))}{l.name}</span> {chatLink(l)}<br />
      <span className="pills"><BallPill l={l} /><StagePill l={l} />{l.ready_to_convert && <span className="pill" style={{ background: "#1f8a4c", color: "#fff" }}>🤝 Ready to convert</span>}
        <span className="pill">{LEAD_KIND[l.kind] || l.kind}</span>{l.platform && l.platform !== "instagram" && <span className="pill">📱 {CHANNEL[l.platform] || l.platform}</span>}
        {l.folder && l.folder !== "primary" && <span className="pill">📥 {FOLDER[l.folder]}</span>}<ByAI by={l.created_by} /></span>
      {l.last_step ? <div className="last"><span className="who">{SIDE[l.last_step.side]}</span> {INTENT[l.last_step.intent] || ""} — {l.last_step.summary} <span className="sub">· {fmtDay(l.last_step.at)}{l.last_step.preview ? " · preview only" : ""}</span></div>
        : l.summary && <div className="small">{l.summary}</div>}
      <Facts f={l.facts} />
      <div className="sub">{l.agency_id && <><Link to={`/agencies/${l.agency_id}`}>🏢 {l.agency}</Link> · </>}{l.brand_id && <><Link to={`/brands/${l.brand_id}`}>🏷️ {l.brand}</Link> · </>}{l.deal_id && <><Link to={`/deals/${l.deal_id}`}>🤝 deal</Link> · </>}</div>
      <button className="ghost small" onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} Conversation{l.steps_count ? ` · ${l.steps_count} steps` : ""}</button>
      {open && <><Proposal l={l} /><Conversation id={l.id} /></>}
    </div>
    <div className="row lead-acts">
      {canApprove && <Act className="main" run={() => api("POST", `/leads/${l.id}/approve`)} done="✅ Added to your dashboard — the chat moved with it">{l.ready_to_convert ? "🤝 Convert" : "✅ Approve"}</Act>}
      {!closed && (l.ball === "reply_needed" || l.ball === "follow_up_due") && <Act className="ok" run={() => api("POST", `/leads/${l.id}/followed-up`)} done="Logged — the 3-day clock restarts">✅ Replied / followed up</Act>}
      {!closed ? <>{l.stage === "lead" && <Act run={() => api("POST", `/leads/${l.id}/outcome`, { outcome: "declined" })} done="Marked declined">❌ Declined</Act>}
        <Act run={() => api("POST", `/leads/${l.id}/outcome`, { outcome: "not_relevant" })} done="Hidden">💤 Not relevant</Act></>
        : <Act run={() => api("POST", `/leads/${l.id}/outcome`, { outcome: null })} done="Back in your conversations">↺ Reopen</Act>}
    </div>
  </div>;
}

/** the last runs of the inbox job, and what each one changed */
export function LastRun({ r }: { r: JobRun | null | undefined }) {
  if (!r) return <span className="muted small">The inbox job hasn't logged a run yet.</span>;
  return <span className="small">🤖 Last inbox check: <b>{fmtDay(r.started_at)} {fmtTime(r.started_at)}</b> · {r.summary || "done"} · <Link to="/leads/runs">what it changed →</Link></span>;
}
export interface JobRun { id: number; started_at: string; finished_at: string | null; summary: string | null; notes: string | null; details?: { lead_id?: number | null; name: string; action: string; steps?: string[] }[] }
export function JobRuns() {
  const { data, error } = useGet<JobRun[]>("/job-runs");
  return <Page title="🤖 Inbox job runs" back={{ to: "/leads", label: "Conversations" }} sub={<p className="muted small" style={{ margin: 0 }}>Runs at 7:34 AM and 7:34 PM. It only reads — it never replies, accepts, deletes or opens unread chats.</p>}>
    {!data ? <Loading error={error} /> : !data.length ? <Empty>No runs logged yet.</Empty> : data.map(r => <Card key={r.id} title={`${fmtDay(r.started_at)} ${fmtTime(r.started_at)} · ${r.summary || ""}`}>
      {r.notes && <p className="small muted">⚠ {r.notes}</p>}
      {r.details?.length ? <div className="list">{r.details.map((d, i) => <div key={i} className="item" style={{ alignItems: "flex-start" }}><span><span className="main-t">{d.name}</span> <span className="pill">{d.action}</span>
        {d.steps?.map((t, j) => <div key={j} className="sub">• {t}</div>)}</span>{d.lead_id ? <Link to={`/leads?open=${d.lead_id}`} className="small">open →</Link> : null}</div>)}</div> : <p className="muted small">Nothing changed.</p>}
    </Card>)}
  </Page>;
}

/** add a conversation that started outside Instagram */
function NewConversation({ done }: { done: () => void }) {
  const [v, setV] = useState({ name: "", handle: "", channel: "whatsapp", kind: "paid", summary: "", first: "" });
  return <Card title="+ New conversation (WhatsApp, email, call…)"><div className="stack" style={{ gap: 6 }}>
    <div className="row"><input placeholder="Brand / person" value={v.name} onChange={e => setV({ ...v, name: e.target.value })} />
      <input placeholder="@instagram (optional)" value={v.handle} onChange={e => setV({ ...v, handle: e.target.value })} />
      <select value={v.channel} onChange={e => setV({ ...v, channel: e.target.value })} style={{ width: "auto" }}>{Object.entries(CHANNEL).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
      <select value={v.kind} onChange={e => setV({ ...v, kind: e.target.value })} style={{ width: "auto" }}>{Object.entries(LEAD_KIND).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>
    <input placeholder="What did they say? e.g. Asked for 2 reels for their Holi launch" value={v.first} onChange={e => setV({ ...v, first: e.target.value })} />
    <div className="row"><Act className="main" disabled={!v.name.trim()} run={() => api("POST", "/leads", { name: v.name.trim(), handle: v.handle || null, channel: v.channel, kind: v.kind, summary: v.first || null,
      first: v.first.trim() ? { at: new Date().toISOString(), side: "them", intent: "enquiry", summary: v.first.trim() } : undefined }).then(done)} done="Added">Add</Act><button onClick={done}>Cancel</button></div>
  </div></Card>;
}

const TABS: [string, string, (l: Lead) => boolean][] = [
  ["reply", "🔴 Reply needed", l => l.ball === "reply_needed"], ["follow", "🟡 Follow up", l => l.ball === "follow_up_due"], ["waiting", "⏳ Waiting", l => l.ball === "waiting"],
  ["convert", "🤝 Ready to convert", l => l.ready_to_convert], ["new", "🆕 To approve", l => l.stage === "lead" && !l.approved_at],
  ["converted", "✅ In dashboard", l => l.stage === "converted"], ["closed", "❌ Declined / 💤", l => l.stage === "declined" || l.stage === "not_relevant"], ["all", "All", () => true]];

export function Leads() {
  const q = new URLSearchParams(useLocation().search), openId = Number(q.get("open")) || null;
  const [tab, setTab] = useState(openId ? "all" : "reply"), [adding, setAdding] = useState(false);
  const { data, error } = useGet<Lead[]>("/leads"), runs = useGet<JobRun[]>("/job-runs?limit=1");
  const list = (data || []).filter(TABS.find(t => t[0] === tab)![2]).filter(l => !openId || tab !== "all" || l.id === openId || true);
  const count = (k: string) => (data || []).filter(TABS.find(t => t[0] === k)![2]).length;
  return <Page title="💬 Conversations" actions={<button className="main" onClick={() => setAdding(true)}>+ Conversation</button>}
    sub={<div className="stack" style={{ gap: 2 }}><LastRun r={runs.data?.[0]} /><p className="muted small" style={{ margin: 0 }}>Every brand chat in one place, recorded as what was asked, offered and agreed. Reply needed = they wrote last. Follow up = we wrote last and no answer for 3 days (again at 7). Nothing goes into your brands or deals until you press Approve / Convert.</p></div>}>
    {adding && <NewConversation done={() => setAdding(false)} />}
    <div className="tabs">{TABS.map(([k, label]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{label}{k !== "all" && data ? ` · ${count(k)}` : ""}</button>)}</div>
    {!data ? <Loading error={error} /> : <Card>{list.length ? <div className="list">{[...list].sort((a, b) => (b.id === openId ? 1 : 0) - (a.id === openId ? 1 : 0) || b.days - a.days || b.priority - a.priority)
      .map(l => <LeadRow key={l.id} l={l} open={l.id === openId} />)}</div> : <Empty>Nothing here 🎉</Empty>}</Card>}
  </Page>;
}

/** the chats linked to a deal / brand / agency, merged into its history */
export function useChatLines(q: string) {
  const { data } = useGet<Step[]>(`/leads/steps?${q}`);
  return (data || []).map(s => ({ id: -s.id, entity_type: "lead", entity_id: s.lead_id, at: s.at, kind: "chat" as any, created_by: s.created_by, files: [] as string[],
    text: `💬 ${SIDE[s.side]} · ${(INTENT[s.intent] || "").replace(/^\S+\s/, "")}${s.channel !== "instagram" ? ` (${CHANNEL[s.channel]})` : ""} — ${s.summary}` }));
}
export const mergeHistory = (lines: any[], chat: any[]) => !chat.length ? lines
  : [...lines.filter(h => !/^(📩 Instagram DM|💬 We replied on Instagram)/.test(h.text)), ...chat].sort((a, b) => b.at.localeCompare(a.at));
