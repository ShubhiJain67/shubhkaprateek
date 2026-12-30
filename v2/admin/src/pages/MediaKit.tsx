import { useEffect, useState } from "react";
import { api, useGet } from "../api";
import { Act, Card, Loading, Page } from "../ui/ui";
import { JsonEditor, Sections } from "../ui/JsonEditor";
import type { Package } from "../types";

// what the media kit shows: text you write here + brands / collab reels worked out from your deals
export function MediaKit() {
  const s = useGet<Record<string, any>>("/settings"), pk = useGet<Package[]>("/packages");
  const [kit, setKit] = useState<Record<string, any> | null>(null);
  useEffect(() => { if (s.data) setKit(s.data.mediakit || {}); }, [s.data]);
  if (!kit || !pk.data) return <Loading error={s.error || pk.error} />;
  return <Page title="Media kit" actions={<><a className="btn" href="https://shubhkaprateek.com/mediakit" target="_blank" rel="noopener">View ↗</a><Act className="main" run={() => api("PUT", "/settings/mediakit", kit)} done="Media kit saved — live now">💾 Save</Act></>}
    sub={<p className="muted small" style={{ margin: 0 }}>Brands, current collabs and collab reels come from your deals (deals with “Show on the media kit”). Order them with <b>Brand Order</b> and <b>Collab Order</b> below.</p>}>
    <Sections value={kit} onChange={setKit} />
    <Packages list={pk.data} />
  </Page>;
}

function Packages({ list }: { list: Package[] }) {
  const AUD: [Package["audience"], string][] = [["public", "On the media kit"], ["private", "Private (sent on request)"], ["ugc", "UGC"]];
  return <Card title="Packages" right={<span className="muted small">A deal that picks a package gets its deliverables</span>}>
    {AUD.map(([a, t]) => <div key={a} className="stack"><h3>{t}</h3>{list.filter(p => p.audience === a).map(p => <PackageRow key={p.id} p={p} />)}
      <Act run={() => api("POST", "/packages", { audience: a, name: "New package", items: [], deliverables: [{ kind: "reel", qty: 1 }] })} done="Added">+ Package</Act></div>)}
  </Card>;
}
function PackageRow({ p }: { p: Package }) {
  const [d, setD] = useState({ name: p.name, price: p.price || "", items: p.items, deliverables: p.deliverables });
  return <div className="card" style={{ background: "var(--field)" }}>
    <div className="grid2"><label className="f">Name<input value={d.name} onChange={e => setD({ ...d, name: e.target.value })} /></label><label className="f">Price<input value={d.price} onChange={e => setD({ ...d, price: e.target.value })} /></label></div>
    <label className="f">What's included<small>one per line, as shown on the kit</small><JsonEditor value={d.items} onChange={v => setD({ ...d, items: v })} /></label>
    <label className="f">Deliverables it creates<JsonEditor value={d.deliverables.map(x => ({ kind: x.kind, qty: x.qty, label: x.label || "" }))} onChange={v => setD({ ...d, deliverables: v })} /></label>
    <div className="row"><Act className="main" run={() => api("PATCH", `/packages/${p.id}`, { ...d, price: d.price || null, items: d.items.filter(Boolean), deliverables: d.deliverables.map((x: any) => ({ kind: x.kind, qty: Number(x.qty) || 1, label: x.label || null })) })} done="Saved">Save</Act>
      <Act className="danger" confirm={`Delete ${p.name}?`} run={() => api("DELETE", `/packages/${p.id}`)}>Delete</Act></div>
  </div>;
}
