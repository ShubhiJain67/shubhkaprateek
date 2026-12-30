// Edits any JSON value with plain fields: text → text box, list of text → one per line, list of objects → rows, object → its fields.
// Used for the media kit and site settings, which are free-form page content.
import { useState } from "react";

type J = any;
const label = (k: string) => k.replace(/([A-Z])/g, " $1").replace(/^./, c => c.toUpperCase());
const blankLike = (x: J): J => (Array.isArray(x) ? [] : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, blankLike(v)])) : typeof x === "number" ? 0 : "");

export function JsonEditor({ value, onChange, depth = 0 }: { value: J; onChange: (v: J) => void; depth?: number }) {
  if (typeof value === "string") return value.length > 70 || value.includes("\n") ? <textarea rows={Math.min(8, 2 + Math.ceil(value.length / 90))} value={value} onChange={e => onChange(e.target.value)} /> : <input value={value} onChange={e => onChange(e.target.value)} />;
  if (typeof value === "number") return <input inputMode="decimal" value={value} onChange={e => onChange(Number(e.target.value) || 0)} />;
  if (typeof value === "boolean") return <input type="checkbox" checked={value} onChange={e => onChange(e.target.checked)} />;
  if (Array.isArray(value)) {
    if (value.every(x => typeof x === "string")) return <textarea rows={Math.max(2, Math.min(10, value.length + 1))} value={value.join("\n")} onChange={e => onChange(e.target.value.split("\n"))} placeholder="one per line" />;
    const mv = (i: number, by: number) => { const n = [...value]; const [x] = n.splice(i, 1); n.splice(i + by, 0, x); onChange(n); };
    return <div className="stack" style={{ gap: 6 }}>{value.map((item, i) => <div key={i} className="row" style={{ alignItems: "start", background: depth ? "transparent" : "var(--field)", borderRadius: 10, padding: depth ? 0 : 8 }}>
      <div style={{ flex: 1, minWidth: 0 }}><JsonEditor value={item} depth={depth + 1} onChange={v => onChange(value.map((x, j) => (j === i ? v : x)))} /></div>
      <span className="row" style={{ gap: 0 }}>{i > 0 && <button type="button" className="ghost" onClick={() => mv(i, -1)}>↑</button>}{i < value.length - 1 && <button type="button" className="ghost" onClick={() => mv(i, 1)}>↓</button>}
        <button type="button" className="x" onClick={() => onChange(value.filter((_, j) => j !== i))}>✕</button></span></div>)}
      <button type="button" style={{ justifySelf: "start" }} onClick={() => onChange([...value, value.length ? blankLike(value[value.length - 1]) : ""])}>+ Add</button></div>;
  }
  if (value && typeof value === "object") {
    const flat = Object.values(value).every(v => typeof v !== "object" || v === null);
    return <div className={flat ? "grid2" : "stack"} style={{ gap: 8 }}>{Object.entries(value).map(([k, v]) => <label key={k} className="f">{label(k)}<JsonEditor value={v ?? ""} depth={depth + 1} onChange={nv => onChange({ ...value, [k]: nv })} /></label>)}</div>;
  }
  return <input value="" onChange={e => onChange(e.target.value)} />;
}

/** one collapsible section per top-level key */
export function Sections({ value, onChange, keys }: { value: Record<string, J>; onChange: (v: Record<string, J>) => void; keys?: string[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return <div className="list">{(keys || Object.keys(value)).map(k => <section key={k} className="card">
    <button type="button" className="ghost" style={{ justifyContent: "space-between", width: "100%", fontSize: 16 }} onClick={() => setOpen(open === k ? null : k)}><b>{label(k)}</b><span>{open === k ? "▴" : "▾"}</span></button>
    {open === k && <JsonEditor value={value[k] ?? ""} onChange={v => onChange({ ...value, [k]: v })} />}
  </section>)}</div>;
}
