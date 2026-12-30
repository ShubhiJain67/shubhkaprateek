// Small SVG charts for the dashboard: a stacked monthly bar chart and a horizontal bar list. Colors: validated default categorical slots 1–5.
import { useState } from "react";
import { rupees } from "./ui";

export const SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac"];
const short = (n: number) => n >= 1e5 ? `₹${(n / 1e5).toFixed(n >= 1e6 ? 0 : 1)}L` : n >= 1e3 ? `₹${Math.round(n / 1e3)}k` : `₹${n}`;
const niceMax = (v: number) => { if (v <= 0) return 1000; const p = 10 ** Math.floor(Math.log10(v)), m = v / p; return (m <= 1 ? 1 : m <= 1.2 ? 1.2 : m <= 1.5 ? 1.5 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 3 ? 3 : m <= 4 ? 4 : m <= 5 ? 5 : m <= 6 ? 6 : m <= 8 ? 8 : 10) * p; };

/** months × sources stacked bars, with a hover tooltip per month */
export function StackedMonths({ months, keys, labels, data }: { months: string[]; keys: string[]; labels: Record<string, string>; data: Record<string, Record<string, { received: number; pending: number }>> }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 720, H = 260, L = 52, R = 8, T = 16, B = 28, pw = W - L - R, ph = H - T - B;
  const tot = (m: string) => keys.reduce((t, k) => t + (data[m]?.[k]?.received || 0) + (data[m]?.[k]?.pending || 0), 0);
  const max = niceMax(Math.max(...months.map(tot), 0)), y = (v: number) => T + ph - (v / max) * ph;
  const bw = Math.min(44, (pw / months.length) * 0.62), x = (i: number) => L + (pw / months.length) * (i + 0.5);
  const used = keys.filter(k => months.some(m => (data[m]?.[k]?.received || 0) + (data[m]?.[k]?.pending || 0) > 0));
  const mLabel = (m: string) => new Date(m + "-01T00:00:00").toLocaleString("en-IN", { month: "short" }) + (m.endsWith("-01") || months[0] === m ? " " + m.slice(2, 4) : "");
  return <div className="viz">
    {used.length > 1 && <div className="legend">{used.map(k => <span key={k}><i style={{ background: SERIES[keys.indexOf(k)] }} />{labels[k]}</span>)}</div>}
    <div style={{ position: "relative" }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Earnings per month" onMouseLeave={() => setHover(null)}>
        {[0, 0.5, 1].map(f => <g key={f}><line x1={L} x2={W - R} y1={y(max * f)} y2={y(max * f)} stroke="#ece6e0" />
          <text x={L - 8} y={y(max * f) + 4} textAnchor="end" fontSize="11" fill="#7a6e66">{short(max * f)}</text></g>)}
        {months.map((m, i) => { let acc = 0; const segs = used.map(k => { const v = (data[m]?.[k]?.received || 0) + (data[m]?.[k]?.pending || 0); const s = { k, y0: acc, y1: acc + v }; acc += v; return s; }).filter(s => s.y1 > s.y0);
          return <g key={m} opacity={hover == null || hover === i ? 1 : 0.45}>
            {segs.map((s, j) => { const top = y(s.y1), h = y(s.y0) - top - (j < segs.length - 1 ? 2 : 0), last = j === segs.length - 1;
              return last ? <path key={s.k} d={`M${x(i) - bw / 2},${top + h} V${top + Math.min(4, h)} Q${x(i) - bw / 2},${top} ${x(i) - bw / 2 + 4},${top} H${x(i) + bw / 2 - 4} Q${x(i) + bw / 2},${top} ${x(i) + bw / 2},${top + Math.min(4, h)} V${top + h} Z`} fill={SERIES[keys.indexOf(s.k)]} />
                : <rect key={s.k} x={x(i) - bw / 2} y={top} width={bw} height={Math.max(0, h)} fill={SERIES[keys.indexOf(s.k)]} />; })}
            <text x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="#7a6e66">{mLabel(m)}</text>
            <rect x={x(i) - pw / months.length / 2} y={T} width={pw / months.length} height={ph + 4} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
          </g>; })}
        <line x1={L} x2={W - R} y1={T + ph} y2={T + ph} stroke="#cfc4ba" />
      </svg>
      {hover != null && (() => { const m = months[hover], left = (x(hover) / W) * 100;
        return <div className="tip" style={{ left: `${left}%`, transform: `translateX(${left > 70 ? "-100%" : left < 30 ? "0" : "-50%"})` }}>
          <b>{new Date(m + "-01T00:00:00").toLocaleString("en-IN", { month: "long", year: "numeric" })} · {rupees(tot(m))}</b>
          {used.filter(k => (data[m]?.[k]?.received || 0) + (data[m]?.[k]?.pending || 0) > 0).map(k => { const d = data[m][k];
            return <div key={k}><i style={{ background: SERIES[keys.indexOf(k)] }} />{labels[k]}: {rupees(d.received + d.pending)}{d.pending ? <span className="muted"> ({rupees(d.pending)} to come)</span> : null}</div>; })}
        </div>; })()}
    </div>
  </div>;
}

/** a ranked list as horizontal bars — one color, value at the end */
export function BarList({ rows, color = SERIES[0] }: { rows: { label: string; value: number; sub?: string }[]; color?: string }) {
  const max = Math.max(...rows.map(r => r.value), 1);
  return <div className="barlist">{rows.map(r => <div key={r.label} className="bl-row" title={r.sub}>
    <span className="bl-label">{r.label}</span>
    <span className="bl-track"><span className="bl-bar" style={{ width: `${Math.max(2, (r.value / max) * 100)}%`, background: color }} /></span>
    <b className="bl-val">{rupees(r.value)}</b></div>)}</div>;
}
