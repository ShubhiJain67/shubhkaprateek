// Activity: what Claude, the daily inbox job, you or the website added — with links. Nothing here can be undone from this page.
import { useState } from "react";
import { Link } from "react-router-dom";
import { useGet } from "../api";
import { Card, Empty, Loading, Page, fmtDay, fmtTime } from "../ui/ui";

const WHO: [string, string][] = [["claude", "🤖 Claude"], ["job", "📩 Inbox job"], ["you", "👤 You"], ["website", "🌐 Website forms"], ["all", "All"]];
const KIND: Record<string, string> = { brand: "🏷️ Brand", agency: "🏢 Agency", poc: "👤 POC", deal: "🤝 Deal", content: "🎬 Content", product: "🛍 Product", lead: "📩 Lead", invoice: "🧾 Invoice", history: "📝 History" };

export function Activity() {
  const [by, setBy] = useState("claude"); const { data, error } = useGet<any>(`/views/activity?by=${by}`);
  return <Page title="🧾 Who added what" sub={<p className="muted small" style={{ margin: 0 }}>Everything is tagged with who made it. Claude and the inbox job can add and edit, but never delete or merge — only you can. Records from before 30 Dec 2026 aren't tagged.</p>}>
    <div className="tabs">{WHO.map(([k, l]) => <button key={k} className={by === k ? "on" : ""} onClick={() => setBy(k)}>{l}</button>)}</div>
    {!data ? <Loading error={error} /> : <div className="cols"><div className="stack">
      <Card title={`Added · ${data.made.length}`}>{data.made.length ? <div className="list">{data.made.map((x: any) => <Link key={x.kind + x.id} to={x.link || "#"} className="item">
        <span><span className="pill">{KIND[x.kind]}</span> {x.label}</span><span className="sub">{by === "all" ? x.created_by + " · " : ""}{fmtDay(x.at)} {fmtTime(x.at)}</span></Link>)}</div> : <Empty>Nothing yet.</Empty>}</Card>
    </div><div className="stack">
      <Card title={`History lines · ${data.history.length}`}>{data.history.length ? <div className="list">{data.history.map((h: any) => <div key={h.id} className="item">
        <span className="small">{h.link ? <Link to={h.link}>{h.entity_type} #{h.entity_id}</Link> : `${h.entity_type} #${h.entity_id}`} · {h.label}</span><span className="sub">{fmtDay(h.at)}</span></div>)}</div> : <Empty>Nothing yet.</Empty>}</Card>
    </div></div>}
  </Page>;
}
