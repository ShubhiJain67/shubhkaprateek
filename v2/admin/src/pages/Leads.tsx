// Conversations: every brand / agency chat, recorded as steps of intent (asked rates → sent rates → agreed), found by the inbox job (7:34 AM / PM) or added by hand.
// Reply needed = they wrote last · Follow up = we wrote last, no answer for 3 days (again at 7) · Approve / Convert moves it into brands / deals, chat included.
import { useState } from "react";
import { TYPE } from "../ui/ui";
import { Link, useParams } from "react-router-dom";
import { api, useGet } from "../api";
import { Act, Card, Empty, Loading, Page, fmtDay, fmtTime } from "../ui/ui";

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

const since = (iso?: string | null) => { if (!iso) return ""; const m = (Date.now() - Date.parse(iso)) / 6e4;
  return m < 60 ? `${Math.max(1, Math.round(m))}m` : m < 1440 ? `${Math.round(m / 60)}h` : m < 1440 * 7 ? `${Math.round(m / 1440)}d` : fmtDay(iso); };
/** one word on what to do: Your turn / Follow up / Waiting / nothing */
export function Status({ l }: { l: Lead }) {
  if (l.ball === "reply_needed") return <span className="st st-r">Your turn</span>;
  if (l.ball === "follow_up_due") return <span className="st st-f">Follow up</span>;
  if (l.ball === "waiting") return <span className="st st-w">Waiting</span>;
  return <span className="st">{l.stage === "converted" ? "In deals" : l.stage === "lead" ? "—" : "Closed"}</span>;
}
/** a chat in a list — like an inbox row: name, the latest message, how long ago, what to do */
export function LeadRow({ l }: { l: Lead }) {
  const s = l.last_step;
  return <Link to={`/leads/${l.id}`} className="chatrow">
    <span className="cr-main"><b>{l.platform === "email" ? "✉️ " : l.platform && l.platform !== "instagram" ? "📱 " : ""}{l.name}</b>
      <span className="cr-last">{s ? <>{s.side === "us" ? "You: " : s.side === "note" ? "Note: " : ""}{s.summary.replace(/^Preview: /, "")}</> : l.summary || l.last_their_text || ""}</span></span>
    <span className="cr-side"><Status l={l} /><small>{since(s?.at || l.last_their_at)}</small></span>
  </Link>;
}

/** the chat itself — their messages left, ours right */
export function Bubbles({ steps }: { steps: Step[] }) {
  if (!steps.length) return <p className="muted small">Nothing recorded yet.</p>;
  let day = "";
  return <div className="bubbles">{[...steps].sort((a, b) => a.at.localeCompare(b.at)).map(s => { const d = fmtDay(s.at), show = d !== day; day = d;
    return <div key={s.id}>{show && <div className="b-day">{d}</div>}
      <div className={`bub b-${s.side}`}><div>{s.summary.replace(/^Preview: /, "")}</div>
        <small>{fmtTime(s.at)}{s.channel !== "instagram" ? ` · ${CHANNEL[s.channel]}` : ""}{s.preview ? " · not read yet" : ""}</small></div></div>; })}</div>;
}

export function LeadPage() {
  const id = Number(useParams().id), { data: all } = useGet<Lead[]>("/leads"), { data: steps } = useGet<Step[]>(`/leads/${id}/steps`);
  const [note, setNote] = useState(""), [side, setSide] = useState("them"), [deals, setDeals] = useState(false);
  const l = all?.find(x => x.id === id);
  if (!l) return <Page title="Chat" back={{ to: "/leads", label: "Chats" }}><Loading /></Page>;
  const closed = l.stage === "declined" || l.stage === "not_relevant", f = l.facts;
  const what = l.ball === "reply_needed" ? `They're waiting for your reply (${l.days ? `${l.days} day${l.days > 1 ? "s" : ""}` : "today"}).`
    : l.ball === "follow_up_due" ? `You wrote last — no answer for ${l.days} days. Send a follow-up.` : l.ball === "waiting" ? "You replied. Waiting for them." : closed ? "Closed." : l.stage === "converted" ? "This is in your deals." : "";
  const tid = /^\d{6,}$/.test(l.thread_key) ? l.thread_key : null, gmail = l.platform === "email" && l.thread_key.startsWith("email:") ? l.thread_key.slice(6) : null;
  const terms = [f.fee != null && `₹${f.fee.toLocaleString("en-IN")}`, f.deliverables?.length && dels(f.deliverables), f.deadline && `by ${fmtDay(f.deadline)}`, f.product && "they send a product"].filter(Boolean);
  return <Page title={l.name} back={{ to: "/leads", label: "Chats" }}
    actions={gmail ? <a className="btn main" href={`https://mail.google.com/mail/u/0/#all/${gmail}`} target="_blank" rel="noopener">Open in Gmail ↗</a> : tid ? <a className="btn main" href={`https://www.instagram.com/direct/t/${tid}/`} target="_blank" rel="noopener">Open in Instagram ↗</a> : l.handle ? <a className="btn" href={`https://www.instagram.com/${l.handle.replace(/^@/, "")}/`} target="_blank" rel="noopener">{l.handle} ↗</a> : null}>
    <Card><div className="chat-top"><Status l={l} /> <span>{what}</span></div>
      {terms.length > 0 && <p className="small" style={{ margin: "6px 0 0" }}><b>Talked about:</b> {terms.join(" · ")}</p>}
      <div className="row" style={{ marginTop: 10 }}>
        {!closed && l.ball !== "waiting" && l.ball !== "none" && <Act className="ok" run={() => api("POST", `/leads/${l.id}/followed-up`)} done="Noted — reminder in 3 days if they don't answer">✅ I replied</Act>}
        {!l.approved_at && !closed && <button className="main" onClick={() => setDeals(!deals)}>➕ Add to deals</button>}
        {l.deal_id && <Link className="btn" to={`/deals/${l.deal_id}`}>Open deal →</Link>}
        {!closed ? <Act run={() => api("POST", `/leads/${l.id}/outcome`, { outcome: "declined" })} done="Closed">✖ Not doing this</Act>
          : <Act run={() => api("POST", `/leads/${l.id}/outcome`, { outcome: null })} done="Reopened">↺ Reopen</Act>}
      </div>
      {deals && <div className="convo" style={{ marginTop: 10 }}><Proposal l={l} /><div className="row" style={{ marginTop: 8 }}>
        <Act className="main" run={() => api("POST", `/leads/${l.id}/approve`).then(() => setDeals(false))} done="Added to your brands and deals">Yes, add it</Act><button onClick={() => setDeals(false)}>Cancel</button></div></div>}
    </Card>
    <Card title="Chat">{steps ? <Bubbles steps={steps} /> : <Loading />}
      <div className="row add-note">
        <select value={side} onChange={e => setSide(e.target.value)} style={{ width: "auto" }}><option value="them">They said</option><option value="us">I said</option><option value="note">Note</option></select>
        <input placeholder="Add something from WhatsApp, a call or email…" value={note} onChange={e => setNote(e.target.value)} />
        <Act className="main" disabled={!note.trim()} run={() => api("POST", `/leads/${l.id}/steps`, { steps: [{ at: new Date().toISOString(), side, intent: "other", summary: note.trim(), channel: side === "note" ? "other" : "whatsapp" }] }).then(() => setNote(""))} done="Added">Add</Act>
      </div>
    </Card>
  </Page>;
}

/** the last runs of the inbox job, and what each one changed */
export function LastRun({ r }: { r: JobRun | null | undefined }) {
  if (!r) return <span className="muted small">The inbox job hasn't logged a run yet.</span>;
  return <span className="small muted">Inbox last checked <b>{fmtDay(r.started_at)} {fmtTime(r.started_at)}</b> · {r.summary || "done"} · <Link to="/leads/runs">details</Link></span>;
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

/** add a chat that started outside Instagram */
function NewConversation({ done }: { done: () => void }) {
  const [v, setV] = useState({ name: "", channel: "whatsapp", first: "" });
  return <Card title="Add a chat from WhatsApp, email or a call"><div className="stack" style={{ gap: 6 }}>
    <div className="row"><input placeholder="Brand or person" value={v.name} onChange={e => setV({ ...v, name: e.target.value })} />
      <select value={v.channel} onChange={e => setV({ ...v, channel: e.target.value })} style={{ width: "auto" }}><option value="whatsapp">WhatsApp</option><option value="email">Email</option><option value="call">Call</option><option value="other">Other</option></select></div>
    <input placeholder="What did they say?" value={v.first} onChange={e => setV({ ...v, first: e.target.value })} />
    <div className="row"><Act className="main" disabled={!v.name.trim()} run={() => api("POST", "/leads", { name: v.name.trim(), channel: v.channel, kind: "other",
      first: v.first.trim() ? { at: new Date().toISOString(), side: "them", intent: "other", summary: v.first.trim() } : undefined }).then(done)} done="Added">Add</Act><button onClick={done}>Cancel</button></div>
  </div></Card>;
}

export function Leads() {
  const [adding, setAdding] = useState(false), [q, setQ] = useState(""), [more, setMore] = useState(false);
  const { data, error } = useGet<Lead[]>("/leads"), runs = useGet<JobRun[]>("/job-runs?limit=1");
  const rows = (data || []).filter(l => !q || l.name.toLowerCase().includes(q.toLowerCase()));
  const by = (f: (l: Lead) => boolean) => rows.filter(f).sort((a, b) => (b.last_step?.at || "").localeCompare(a.last_step?.at || ""));
  const turn = by(l => l.ball === "reply_needed"), follow = by(l => l.ball === "follow_up_due").sort((a, b) => b.days - a.days), wait = by(l => l.ball === "waiting"), rest = by(l => l.ball === "none");
  const Sec = ({ title, hint, list }: { title: string; hint: string; list: Lead[] }) => list.length ? <Card title={`${title} · ${list.length}`}><p className="muted small" style={{ margin: "-6px 0 6px" }}>{hint}</p><div className="chatlist">{list.map(l => <LeadRow key={l.id} l={l} />)}</div></Card> : null;
  return <Page title="💬 Chats" actions={<button onClick={() => setAdding(true)}>+ Add chat</button>} sub={<LastRun r={runs.data?.[0]} />}>
    {adding && <NewConversation done={() => setAdding(false)} />}
    <input placeholder="Search a brand…" value={q} onChange={e => setQ(e.target.value)} style={{ maxWidth: 320 }} />
    {!data ? <Loading error={error} /> : <>
      <Sec title="🔴 Your turn" hint="They wrote last — reply to these." list={turn} />
      <Sec title="🟡 Follow up" hint="You wrote last and they haven't answered for 3+ days." list={follow} />
      <Sec title="⏳ Waiting on them" hint="You replied recently. Nothing to do yet." list={wait} />
      {rest.length > 0 && <button className="ghost" onClick={() => setMore(!more)}>{more ? "▾" : "▸"} Closed / in deals · {rest.length}</button>}
      {more && <Sec title="Closed / in deals" hint="Said no, not relevant, or already in your deals." list={rest} />}
      {!turn.length && !follow.length && !wait.length && <Empty>Nothing to reply to 🎉</Empty>}
    </>}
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
