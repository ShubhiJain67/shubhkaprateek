// POCs: the people we talk to at a brand or an agency. One card, used on the brand page and the agency page.
import { useState } from "react";
import { api } from "../api";
import { Act, Card, Empty, clean, useToast } from "../ui/ui";
import type { Poc } from "../types";

const blank = { name: "", role: "", phone: "", email: "", instagram: "", notes: "" };
export const pocLine = (p: Poc) => [p.role, p.instagram, p.phone, p.email].filter(Boolean).join(" · ");
export const PocLinks = ({ p }: { p: Poc }) => <span className="small">{p.role && <span className="muted">{p.role} · </span>}
  {p.phone && <><a href={`tel:${p.phone.replace(/\s+/g, "")}`}>{p.phone}</a> · <a href={`https://wa.me/${p.phone.replace(/[^\d]/g, "")}`} target="_blank" rel="noopener">WhatsApp</a></>}
  {p.phone && p.email ? " · " : ""}{p.email && <a href={`mailto:${p.email}`}>{p.email}</a>}
  {p.instagram && <>{p.phone || p.email ? " · " : ""}<a href={`https://www.instagram.com/${p.instagram.replace(/^@/, "")}/`} target="_blank" rel="noopener">📸 {p.instagram}</a></>}</span>;

function PocForm({ init, onSave, onCancel }: { init: typeof blank; onSave: (v: any) => Promise<unknown>; onCancel: () => void }) {
  const [v, setV] = useState(init); const toast = useToast(); const f = (k: keyof typeof blank) => ({ value: v[k], onChange: (e: any) => setV({ ...v, [k]: e.target.value }) });
  return <form className="rowedit poc" onSubmit={async e => { e.preventDefault(); if (!v.name.trim()) return toast("Name first"); try { await onSave(clean(v as any)); } catch (x: any) { toast("⚠ " + x.message); } }}>
    <input placeholder="Name" {...f("name")} autoFocus /><input placeholder="Role (e.g. Brand manager)" {...f("role")} /><input placeholder="Phone" {...f("phone")} /><input placeholder="Email" {...f("email")} /><input placeholder="Instagram they messaged from" {...f("instagram")} />
    <span className="row"><button className="main">Save</button><button type="button" onClick={onCancel}>Cancel</button></span>
    <input placeholder="Notes (optional)" {...f("notes")} style={{ gridColumn: "1 / -1" }} />
  </form>;
}

export function PocsCard({ owner, pocs, title = "POCs" }: { owner: { brand_id: number } | { agency_id: number }; pocs: Poc[]; title?: string }) {
  const [edit, setEdit] = useState<number | "new" | null>(null);
  return <Card title={`${title} · ${pocs.length}`} right={edit === null && <button onClick={() => setEdit("new")}>+ Add person</button>}>
    {edit === "new" && <PocForm init={blank} onCancel={() => setEdit(null)} onSave={async v => { await api("POST", "/pocs", { ...owner, ...v }); setEdit(null); }} />}
    {pocs.length ? <div className="list">{pocs.map(p => edit === p.id
      ? <PocForm key={p.id} init={{ name: p.name, role: p.role || "", phone: p.phone || "", email: p.email || "", instagram: p.instagram || "", notes: p.notes || "" }} onCancel={() => setEdit(null)} onSave={async v => { await api("PATCH", `/pocs/${p.id}`, v); setEdit(null); }} />
      : <div key={p.id} className="item"><span style={{ minWidth: 0 }}><span className="main-t">👤 {p.name}</span><br /><PocLinks p={p} />{p.notes && <><br /><span className="sub">{p.notes}</span></>}</span>
        <span className="row"><button onClick={() => setEdit(p.id)}>✏️</button><Act className="x" confirm={`Remove ${p.name}? They'll be taken off any deals too.`} run={() => api("DELETE", `/pocs/${p.id}`)} done="Removed">✕</Act></span></div>)}</div>
      : edit !== "new" && <Empty>No one saved yet.</Empty>}
  </Card>;
}
