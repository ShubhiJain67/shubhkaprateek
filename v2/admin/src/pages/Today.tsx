import { Link } from "react-router-dom";
import { media, useGet } from "../api";
import { ByAI, TYPE, Card, ConceptPill, Loading, Page, StagePill, fmtDay, rupees, KIND } from "../ui/ui";
import type { Concept, DealListItem, Earning } from "../types";
import { LastRun, LeadRow, type Lead } from "./Leads";

export const ConceptRow = ({ c, date }: { c: Concept; date?: "post" | "shoot" }) => (
  <Link to={`/content/${c.id}`} className="item">
    <span><span className="main-t">{c.brand ? <span className="pill brand">🤝 {c.brand}</span> : null} {c.kind !== "reel" && <span className="pill k">{KIND[c.kind]}</span>} {c.deal_id ? c.title.replace(/^.*? · /, "") : c.title}</span>
      <br /><span className="sub">{date === "shoot" ? `🎥 shoot ${fmtDay(c.shoot_on)}` : c.post_on ? `📅 ${c.status === "posted" ? "posted" : "post"} ${fmtDay(c.post_on)}` : "not scheduled"}{c.products ? ` · 🛍 ${c.products}` : ""}</span></span>
    <ConceptPill s={c.status} />
  </Link>);
export const DealRow = ({ d }: { d: DealListItem }) => (
  <Link to={`/deals/${d.id}`} className="item">
    <span className="row" style={{ flexWrap: "nowrap", minWidth: 0 }}>{d.logo ? <img className="logo-s" src={media(d.logo)} alt="" /> : <span className="logo-s" />}
      <span><span className="main-t">{d.brand}</span> <span className={`pill t-${d.type}`}>{TYPE[d.type] || d.type}</span> <span className="sub">{d.package ? `· ${d.package}` : ""}{d.fee ? ` · ${rupees(d.fee)}` : /barter/i.test(d.package || "") ? "" : " · barter"}{d.agency ? ` · via ${d.agency}` : ""}</span> <ByAI by={d.created_by} /><br /><span className="sub">{d.next_date ? `next: ${fmtDay(d.next_date)}` : `updated ${fmtDay(d.updated_at)}`}</span></span></span>
    <StagePill st={d.stage} />
  </Link>);

export function Today() {
  const { data, error } = useGet<any>("/views/today");
  if (!data) return <Loading error={error} />;
  const sec = (title: string, list: Concept[], date?: "post" | "shoot") => list.length ? <Card title={`${title} · ${list.length}`}><div className="list">{list.map(c => <ConceptRow key={c.id} c={c} date={date} />)}</div></Card> : null;
  const nothing = !data.overdue.length && !data.review.length && !data.shoot.length && !data.post.length && !data.new_deals.length && !data.late_deals.length;
  return <Page title={`Today · ${fmtDay(data.today)}`} actions={<><Link to="/deals/new" className="btn">+ Deal</Link><Link to="/content?add=1" className="btn main">+ Idea</Link></>}>
    <div className="stats">
      <div className="stat"><b>{rupees(data.money.this_month)}</b><span>received this month</span></div>
      <div className="stat"><b>{rupees(data.money.pending)}</b><span>still to come</span></div>
      <div className="stat"><b>{data.post.length}</b><span>to post this week</span></div>
      <div className="stat"><b>{data.review.length}</b><span>waiting for approval</span></div>
    </div>
    {nothing && <Card><p className="muted">Nothing urgent. Plan something on the <Link to="/calendar">calendar</Link>.</p></Card>}
    {sec("⚠ Past their post date", data.overdue)}
    <div className="lastrun"><LastRun r={data.last_run} /></div>
    {(() => { const ready = new Set((data.ready_to_convert || []).map((l: Lead) => l.id)); data.reply_first = (data.reply_first || []).filter((l: Lead) => !ready.has(l.id)); return null; })()}
    {data.reply_first?.length > 0 && <Card title={`🔴 Your turn — reply · ${data.reply_first.length}`} right={<Link to="/leads" className="small">All chats →</Link>}><div className="chatlist">{[...data.reply_first].sort((a: Lead, b: Lead) => b.priority - a.priority || b.days - a.days).slice(0, 10).map((l: Lead) => <LeadRow key={l.id} l={l} />)}</div></Card>}
    {data.follow_ups?.length > 0 && <Card title={`🟡 Follow up — no answer for 3+ days · ${data.follow_ups.length}`}><div className="chatlist">{data.follow_ups.slice(0, 10).map((l: Lead) => <LeadRow key={l.id} l={l} />)}</div></Card>}
    {data.ready_to_convert?.length > 0 && <Card title={`🤝 Agreed in chat — add to deals · ${data.ready_to_convert.length}`}><div className="chatlist">{data.ready_to_convert.map((l: Lead) => <LeadRow key={l.id} l={l} />)}</div></Card>}
    {data.late_deals.length > 0 && <Card title={`⚠ Deals past their Post by · ${data.late_deals.length}`} tone="warn"><div className="list">{data.late_deals.map((d: DealListItem) => <DealRow key={d.id} d={d} />)}</div></Card>}
    {sec("📤 Waiting for the brand's approval", data.review)}
    {sec("🎥 To shoot (next 7 days)", data.shoot, "shoot")}
    {sec("📅 To post (next 7 days)", data.post.filter((c: Concept) => !data.overdue.some((o: Concept) => o.id === c.id)))}
    {data.new_deals.length > 0 && <Card title={`📩 New enquiries · ${data.new_deals.length}`}><div className="list">{data.new_deals.map((d: DealListItem) => <DealRow key={d.id} d={d} />)}</div></Card>}
    {data.files_to_share?.length > 0 && <Card title={`📤 Posted — share the content files · ${data.files_to_share.length}`}><div className="list">{data.files_to_share.map((d: DealListItem) => <DealRow key={d.id} d={d} />)}</div></Card>}
    {data.waiting_product.length > 0 && <Card title="📦 Waiting for the product"><div className="list">{data.waiting_product.map((d: DealListItem) => <DealRow key={d.id} d={d} />)}</div></Card>}
    {data.payments_due.length > 0 && <Card title="💸 Payments to collect"><table className="table"><tbody>{data.payments_due.map((e: Earning) =>
      <tr key={e.id}><td><Link to={`/deals/${e.deal_id}`}>{e.brand}</Link></td><td>{rupees(e.amount)}</td><td className="muted">{e.due_on ? `due ${fmtDay(e.due_on)}` : "no due date"}</td></tr>)}</tbody></table></Card>}
  </Page>;
}
