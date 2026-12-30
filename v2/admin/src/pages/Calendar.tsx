// Month grid: drag a concept to a day to set its post date; drag to the tray to unschedule.
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, useGet } from "../api";
import { Card, Loading, Page, todayIso, useToast } from "../ui/ui";
import type { Concept } from "../types";

const iso = (d: Date) => d.toISOString().slice(0, 10);
export function Calendar() {
  const toast = useToast();
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const first = new Date(month + "-01T00:00:00Z"), start = new Date(first.getTime() - ((first.getUTCDay() + 6) % 7) * 864e5);
  const days = Array.from({ length: 42 }, (_, i) => iso(new Date(start.getTime() + i * 864e5)));
  const { data, error } = useGet<any>(`/views/calendar?from=${days[0]}&to=${days[41]}`);
  const [over, setOver] = useState<string | null>(null);
  const shift = (n: number) => { const d = new Date(first); d.setUTCMonth(d.getUTCMonth() + n); setMonth(iso(d).slice(0, 7)); };
  const drop = async (day: string | null, e: React.DragEvent) => { e.preventDefault(); setOver(null); const id = +e.dataTransfer.getData("text/concept"); if (!id) return;
    try { await api("PATCH", `/concepts/${id}`, { post_on: day }); toast(day ? "📅 Scheduled" : "Moved to To schedule"); } catch (x: any) { toast("⚠ " + x.message); } };
  const ev = (c: Concept, type: string) => <Link key={type + c.id} to={`/content/${c.id}`} draggable={type !== "posted"} onDragStart={e => e.dataTransfer.setData("text/concept", String(c.id))}
    className={`ev ${type === "posted" ? "posted" : type === "shoot" ? "shoot" : c.deal_id ? "collab" : ""}`} title={c.title}>{type === "shoot" ? "🎥 " : type === "posted" ? "✅ " : c.deal_id ? "🤝 " : ""}{c.brand ? c.brand + " · " : ""}{c.deal_id ? c.title.replace(/^.*? · /, "") : c.title}</Link>;
  if (!data) return <Loading error={error} />;
  const label = first.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
  // collab pieces first, then our own ideas
  const tray = [...data.unscheduled].sort((a: Concept, b: Concept) => (b.deal_id ? 1 : 0) - (a.deal_id ? 1 : 0));
  return <Page title="Calendar" actions={<><button onClick={() => shift(-1)}>‹</button><b style={{ minWidth: 140, textAlign: "center" }}>{label}</b><button onClick={() => shift(1)}>›</button><button onClick={() => setMonth(todayIso().slice(0, 7))}>Today</button></>}>
    <Card title={`To schedule · ${tray.length}`} right={<span className="muted small">drag onto a day</span>}>
      <div className={`tray${over === "tray" ? " drop" : ""}`} onDragOver={e => { e.preventDefault(); setOver("tray"); }} onDragLeave={() => setOver(null)} onDrop={e => drop(null, e)}>
        {tray.length ? tray.map((c: Concept) => ev(c, "post")) : <span className="muted small">Everything has a date.</span>}</div>
    </Card>
    <div className="cal">
      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => <div key={d} className="dow">{d}</div>)}
      {days.map(d => <div key={d} className={`day${d.slice(0, 7) !== month ? " out" : ""}${d === todayIso() ? " today" : ""}${over === d ? " drop" : ""}`}
        onDragOver={e => { e.preventDefault(); setOver(d); }} onDragLeave={() => setOver(null)} onDrop={e => drop(d, e)}>
        <span className="num">{+d.slice(8)}</span>
        {data.items.filter((i: any) => i.day === d).sort((a: any, b: any) => (b.concept.deal_id ? 1 : 0) - (a.concept.deal_id ? 1 : 0)).map((i: any) => ev(i.concept, i.type))}
        {data.deadlines.filter((x: any) => x.post_by === d).map((x: any) => <Link key={"pb" + x.deal_id} to={`/deals/${x.deal_id}`} className="ev deadline">⏰ {x.brand} post by</Link>)}
        {data.deadlines.filter((x: any) => x.payment_due === d).map((x: any) => <Link key={"pd" + x.deal_id} to={`/deals/${x.deal_id}`} className="ev pay">💸 {x.brand} payment</Link>)}
      </div>)}
    </div>
  </Page>;
}
