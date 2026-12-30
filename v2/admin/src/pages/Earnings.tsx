import { useState } from "react";
import { Link } from "react-router-dom";
import { api, useGet } from "../api";
import { Act, Card, Loading, Page, fmtDay, rupees, todayIso, useToast } from "../ui/ui";
import type { Earning } from "../types";
import { BarList, StackedMonths } from "../ui/charts";

const SRC: Record<string, string> = { fee: "💼 Fees", product: "📦 Product worth", affiliate: "💰 Affiliate", amazon: "🛒 Amazon", other: "➕ Other" };
const RANGES: [string, string, () => [string, string]][] = [
  ["month", "This month", () => [todayIso().slice(0, 8) + "01", todayIso()]], ["30", "Last 30 days", () => [new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10), todayIso()]],
  ["year", "This year", () => [todayIso().slice(0, 4) + "-01-01", todayIso()]], ["all", "All time", () => ["2000-01-01", "9999-12-31"]]];

export function Earnings() {
  const [range, setRange] = useState("all"), [from, to] = RANGES.find(r => r[0] === range)![2]();
  const { data, error } = useGet<any>(`/views/earnings?from=${from}&to=${to}`); const [src, setSrc] = useState("all");
  if (!data) return <Loading error={error} />;
  const lines: (Earning & { extra: any })[] = data.lines.filter((l: Earning) => src === "all" || l.source === src);
  const amazonMonths = [...new Set<string>(data.lines.filter((l: Earning) => l.source === "amazon" && l.status === "pending").map((l: Earning) => l.batch!.slice(7)))];
  return <Page title="Earnings" actions={<div className="row">{RANGES.map(([k, t]) => <button key={k} className={`chip${range === k ? " on" : ""}`} onClick={() => setRange(k)}>{t}</button>)}</div>}>
    <div className="stats"><div className="stat"><b>{rupees(data.total)}</b><span>total</span></div><div className="stat"><b>{rupees(data.received)}</b><span>received</span></div><div className="stat"><b>{rupees(data.pending)}</b><span>still to come</span></div>
      {data.by_source.map((s: any) => <div key={s.key} className="stat"><b>{rupees(s.received + s.pending)}</b><span>{SRC[s.key]}{s.pending ? ` · ${rupees(s.pending)} pending` : ""}</span></div>)}</div>
    <MonthChart lines={data.lines} range={range} />
    <div className="cols"><div className="stack">
      <Card title="Lines" right={<select value={src} onChange={e => setSrc(e.target.value)} style={{ width: "auto" }}><option value="all">Everything</option>{Object.entries(SRC).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>}>
        <div className="tablebox"><table className="table"><thead><tr><th>Day</th><th>What</th><th>From</th><th>₹</th><th>Status</th></tr></thead><tbody>{lines.slice(0, 400).map(l => <tr key={l.id}>
          <td className="small">{fmtDay(l.earned_on, true)}</td><td>{SRC[l.source].split(" ")[0]} {l.label}{l.source === "amazon" && l.extra?.items ? <span className="muted small"> · {l.extra.items} sold</span> : ""}</td>
          <td className="small">{l.deal_id ? <Link to={`/deals/${l.deal_id}`}>{l.brand || "deal"}</Link> : l.brand}{l.agency && <span className="muted"> · paid by {l.agency}</span>}</td><td><b>{rupees(l.amount)}</b></td>
          <td className="small">{l.status === "received" ? "✅" : "⏳ pending"}{l.due_on && l.status === "pending" ? ` · due ${fmtDay(l.due_on)}` : ""}</td></tr>)}</tbody></table></div>
      </Card></div>
      <div className="stack">
        <AmazonImport />
        {amazonMonths.length > 0 && <Card title="Amazon payouts">{amazonMonths.sort().map(m => <div key={m} className="row between"><span>{m} · {rupees(data.lines.filter((l: Earning) => l.batch === "amazon:" + m).reduce((t: number, l: Earning) => t + l.amount, 0))}</span>
          <Act className="ok" run={() => api("POST", `/earnings/amazon/${m}/receive`, {})} done="Marked paid">Paid out ✓</Act></div>)}</Card>}
        <AddOther />
        <Card title="Top brands"><BarList rows={data.by_brand.filter((m: any) => m.key !== "—").slice(0, 10).map((m: any) => ({ label: m.key, value: m.received + m.pending, sub: m.pending ? `${rupees(m.pending)} still to come` : undefined }))} /></Card>
      </div></div>
  </Page>;
}

function AmazonImport() {
  const toast = useToast(); const [csv, setCsv] = useState(""), [pv, setPv] = useState<any>(null);
  return <Card title="🛒 Amazon Associates upload">
    <p className="muted small" style={{ margin: 0 }}>Associates Central → Reports → <b>Earnings</b> → pick the month → Download CSV. Uploading a month again replaces it.</p>
    <label className="btn">📄 Choose CSV<input type="file" accept=".csv,text/csv" hidden onChange={async e => { const f = e.target.files?.[0]; if (!f) return; const t = await f.text(); setCsv(t);
      try { setPv(await api("POST", "/earnings/import/amazon", { csv: t, preview: true })); } catch (x: any) { toast("⚠ " + x.message); setCsv(""); } }} /></label>
    {pv && <><p style={{ margin: 0 }}>{pv.lines} sales · <b>{rupees(pv.total)}</b> · {pv.months.join(", ")}</p>
      <Act className="main" run={async () => { const r = await api("POST", "/earnings/import/amazon", { csv }); setPv(null); setCsv(""); toast(`Imported ${rupees(r.total)}${r.skipped.length ? ` (skipped already-paid ${r.skipped.join(", ")})` : ""}`); }}>Import</Act></>}
  </Card>;
}

function AddOther() {
  const [d, setD] = useState({ source: "other", amount: "", label: "", earned_on: todayIso() });
  return <Card title="+ Other money"><div className="stack">
    <div className="row"><select value={d.source} onChange={e => setD({ ...d, source: e.target.value })} style={{ width: "auto" }}><option value="other">➕ Other</option><option value="affiliate">💰 Affiliate</option></select>
      <input placeholder="₹" inputMode="numeric" value={d.amount} onChange={e => setD({ ...d, amount: e.target.value })} style={{ width: 110 }} /><input type="date" value={d.earned_on} onChange={e => setD({ ...d, earned_on: e.target.value })} style={{ width: 160 }} /></div>
    <input placeholder="What for" value={d.label} onChange={e => setD({ ...d, label: e.target.value })} />
    <Act className="main" run={async () => { await api("POST", "/earnings", { ...d, amount: Number(d.amount.replace(/[^\d]/g, "")) || 0, status: "received" }); setD({ ...d, amount: "", label: "" }); }} done="Added">Add (received)</Act>
  </div></Card>;
}

/** money per month, stacked by where it came from (fees, product worth, affiliate, Amazon, other) */
function MonthChart({ lines, range }: { lines: Earning[]; range: string }) {
  const keys = Object.keys(SRC), data: Record<string, Record<string, { received: number; pending: number }>> = {};
  for (const l of lines) { const m = l.earned_on.slice(0, 7); const d = ((data[m] ||= {})[l.source] ||= { received: 0, pending: 0 }); if (l.status === "received") d.received += l.amount; else if (l.status === "pending") d.pending += l.amount; }
  let have = Object.keys(data).sort(); if (!have.length) return null;
  if (range === "all" || range === "year") {   // every month from the first one to now, gaps included, at most the last 18
    const end = todayIso().slice(0, 7), out: string[] = []; let [yy, mm] = have[0].split("-").map(Number);
    while (`${yy}-${String(mm).padStart(2, "0")}` <= (have[have.length - 1] > end ? have[have.length - 1] : end)) { out.push(`${yy}-${String(mm).padStart(2, "0")}`); if (++mm > 12) { mm = 1; yy++; } }
    have = out.slice(-18);
  }
  const labels = Object.fromEntries(keys.map(k => [k, SRC[k].replace(/^\S+\s/, "")]));
  return <Card title="📊 Money per month" right={<span className="muted small">hover a month for the split · includes what's still to come</span>}>
    <StackedMonths months={have} keys={keys} labels={labels} data={data} />
  </Card>;
}
