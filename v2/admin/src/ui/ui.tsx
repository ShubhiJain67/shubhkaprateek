// The dashboard's building blocks. Pages are made only of these + plain HTML.
import { createContext, useContext, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { ConceptStatus, HistoryLine, Kind, Stage } from "../types";
import { api, fileToData, media } from "../api";

// ───────────── formatting
const IST = { timeZone: "Asia/Kolkata" } as const;
export const fmtDay = (d?: string | null, year = false) => (d ? new Date(d.length === 10 ? d + "T12:00:00+05:30" : d).toLocaleDateString("en-IN", { ...IST, day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) }) : "—");
export const fmtTime = (d?: string | null) => (d && d.length > 10 ? new Date(d).toLocaleTimeString("en-IN", { ...IST, hour: "numeric", minute: "2-digit" }) : "");
export const rupees = (n?: number | null) => (n == null ? "—" : "₹" + Math.round(n).toLocaleString("en-IN"));
export const todayIso = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
export const nowLocal = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 16);
export const KIND: Record<Kind, string> = { reel: "🎬 Reel", post: "🖼 Post", story: "📱 Story" };
export const TYPE: Record<string, string> = { collab: "🤝 Collab", ugc: "📹 UGC", pr: "📦 PR", campaign: "📣 Campaign", shoutout: "📢 Shoutout" };
export const CSTATUS: Record<ConceptStatus, string> = { idea: "Idea", planned: "Planned", to_shoot: "To shoot", shot: "Shot", in_review: "Waiting for approval", approved: "Approved", posted: "Posted", dropped: "Dropped" };
export const MOVE_BTN: Partial<Record<ConceptStatus, string>> = { planned: "📝 Planned", to_shoot: "🎥 Ready to shoot", shot: "🎬 Mark shot", in_review: "📤 Sent for approval", approved: "👍 Approved", dropped: "🗑 Drop", idea: "↺ Back to idea" };

// ───────────── toasts
const ToastCtx = createContext<(m: string) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<{ t: string; k: number } | null>(null);
  const show = (t: string) => { const k = Date.now(); setMsg({ t, k }); setTimeout(() => setMsg(m => (m?.k === k ? null : m)), 3200); };
  return <ToastCtx.Provider value={show}>{children}{msg && <div className="toast" role="status">{msg.t}</div>}</ToastCtx.Provider>;
}
export const useToast = () => useContext(ToastCtx);

/** a button that runs an async action: busy while it runs, toast on success / error */
export function Act({ run, done, children, className = "", confirm, disabled, title }: { run: () => Promise<unknown>; done?: string; children: ReactNode; className?: string; confirm?: string; disabled?: boolean; title?: string }) {
  const toast = useToast(); const [busy, setBusy] = useState(false);
  return <button type="button" className={className} disabled={busy || disabled} title={title} onClick={async () => {
    if (confirm && !window.confirm(confirm)) return;
    setBusy(true); try { await run(); if (done) toast(done); } catch (e: any) { toast("⚠ " + e.message); } finally { setBusy(false); }
  }}>{busy ? "…" : children}</button>;
}

// ───────────── layout
export function Page({ title, back, actions, children, sub }: { title: ReactNode; back?: { to: string; label: string }; actions?: ReactNode; children: ReactNode; sub?: ReactNode }) {
  return <>
    {back && <Link to={back.to} className="back">← {back.label}</Link>}
    <div className="between"><h1>{title}</h1>{actions && <div className="row">{actions}</div>}</div>
    {sub}
    {children}
  </>;
}
export function Card({ title, right, children, tone, id }: { title?: ReactNode; right?: ReactNode; children: ReactNode; tone?: "brief" | "warn"; id?: string }) {
  return <section className={`card${tone ? " " + tone : ""}`} id={id}>{(title || right) && <div className="between card-h"><h2>{title}</h2>{right}</div>}{children}</section>;
}
export function Loading({ error }: { error?: string | null }) { return error ? <p className="empty">⚠ {error}</p> : <p className="empty">Loading…</p>; }
export function Empty({ children }: { children: ReactNode }) { return <p className="empty">{children}</p>; }
/** label → value rows; empty values are skipped */
export function KV({ rows }: { rows: [string, ReactNode][] }) {
  const r = rows.filter(([, v]) => v !== null && v !== undefined && v !== "" && v !== false);
  return r.length ? <dl className="kv">{r.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> : <p className="muted">Nothing filled in yet.</p>;
}
export const Ext = ({ href, children }: { href?: string | null; children?: ReactNode }) => (href ? <a href={href} target="_blank" rel="noopener">{children ?? href.replace(/^https?:\/\/(www\.)?/, "").slice(0, 48)}</a> : null);

// ───────────── status pills
export const ConceptPill = ({ s }: { s: ConceptStatus }) => <span className={`pill c-${s}`}>{CSTATUS[s]}</span>;
export const StagePill = ({ st }: { st: Stage }) => <span className={`pill d-${st.stage}`}>{st.label}{st.detail && st.stage === "in_production" ? ` · ${st.detail}` : ""}{st.late ? " · late" : ""}</span>;
export function Steps({ steps, at }: { steps: ConceptStatus[]; at: ConceptStatus }) {
  const i = steps.indexOf(at);
  return <div className="steps">{steps.map((s, k) => <span key={s} className={at === "dropped" ? "" : k < i ? "done" : k === i ? "now" : ""}>{CSTATUS[s]}{k < i ? " ✓" : ""}</span>)}</div>;
}
export function Owed({ st }: { st: Stage }) {
  const e = Object.entries(st.owed); if (!e.length) return null;
  return <span className="owed">{e.map(([k, v]) => <span key={k} className={v.posted >= v.owed ? "met" : ""}>{KIND[k as Kind]?.split(" ")[0]} {v.posted}/{v.owed}</span>)}</span>;
}

// ───────────── history (+ add a note with photos / PDFs)
export function History({ entity, lines, note }: { entity: string; lines: HistoryLine[]; note?: string }) {
  const toast = useToast(); const [text, setText] = useState(""); const [at, setAt] = useState(nowLocal()); const [files, setFiles] = useState<File[]>([]); const [busy, setBusy] = useState(false);
  const add = async () => {
    if (!text.trim() && !files.length) return toast("Write what happened or attach a file");
    setBusy(true);
    try { const data = await Promise.all(files.slice(0, 6).map(f => fileToData(f)));
      await api("POST", "/events", { entity, text, at: new Date(at + ":00+05:30").toISOString(), files: data }); setText(""); setFiles([]); toast("✍️ Added to history"); }
    catch (e: any) { toast("⚠ " + e.message); } finally { setBusy(false); }
  };
  return <Card title="History">
    <div className="row note-form">
      <input placeholder="✍️ Add to history — e.g. Shared product links with the brand" value={text} maxLength={500} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === "Enter" && add()} style={{ flex: "1 1 240px" }} />
      <input type="datetime-local" value={at} onChange={e => setAt(e.target.value)} style={{ width: "auto" }} />
      <label className="btn">📎 {files.length ? `${files.length} file${files.length > 1 ? "s" : ""}` : "Photos / PDF"}<input type="file" hidden multiple accept="image/*,application/pdf" onChange={e => setFiles([...(e.target.files || [])])} /></label>
      <button className="main" disabled={busy} onClick={add}>{busy ? "…" : "+ Add"}</button>
    </div>
    {note && <p className="muted small">{note}</p>}
    <div className="hist">{lines.length ? lines.map(l => <div key={l.id} className={`h ${l.kind}`}>
      <b className="d">{fmtDay(l.at)}<small>{fmtTime(l.at)}</small></b>
      <span>{(l as any).created_by === "claude" || (l as any).created_by === "job" ? <span className="by-ai" title={(l as any).created_by === "job" ? "Added by the daily inbox job" : "Added by Claude"}>🤖 </span> : null}{l.text}{l.files.map(f => /\.pdf$/i.test(f) ? <a key={f} className="file" href={media(f)} target="_blank" rel="noopener">📄 PDF</a> : <a key={f} href={media(f)} target="_blank" rel="noopener"><img className="note-img" src={media(f)} alt="" /></a>)}
        {l.kind === "note" && <Act className="x" run={() => api("DELETE", `/events/${l.id}`)} confirm="Delete this note?" done="Note deleted">✕</Act>}</span>
    </div>) : <p className="muted">Nothing yet.</p>}</div>
  </Card>;
}

// ───────────── small form helpers: controlled draft objects
export function useDraft<T extends object>(initial: T) {
  const [d, set] = useState<T>(initial);
  const f = <K extends keyof T>(k: K) => ({ value: (d[k] ?? "") as any, onChange: (e: { target: { value: string } }) => set(x => ({ ...x, [k]: e.target.value })) });
  return { d, set, f, patch: (p: Partial<T>) => set(x => ({ ...x, ...p })) };
}
/** "" → null, numeric strings → numbers for the given keys */
export function clean<T extends Record<string, any>>(o: T, numbers: string[] = []): T {
  const out: any = {}; for (const [k, v] of Object.entries(o)) out[k] = v === "" ? null : numbers.includes(k) && v != null ? Number(String(v).replace(/[^\d.]/g, "")) || null : v; return out;
}

/** 🤖 marker on anything Claude or the inbox job made */
export const ByAI = ({ by }: { by?: string | null }) => by === "claude" || by === "job" ? <span className="pill by-ai" title={by === "job" ? "Added by the daily inbox job" : "Added by Claude"}>🤖 {by === "job" ? "Inbox job" : "Claude"}</span> : null;
