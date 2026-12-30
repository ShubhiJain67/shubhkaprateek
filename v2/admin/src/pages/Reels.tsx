import { useState } from "react";
import { Link } from "react-router-dom";
import { api, media, useGet } from "../api";
import { Act, Card, Loading, Page, KIND, fmtDay, useToast } from "../ui/ui";
import { ProductPicker } from "./Content";
import type { Product, Reel } from "../types";

export function Reels() {
  const { data, error } = useGet<Reel[]>("/reels"), prods = useGet<Product[]>("/products"); const toast = useToast();
  const [url, setUrl] = useState(""), [pick, setPick] = useState<number | null>(null), [kind, setKind] = useState("reel");
  if (!data) return <Loading error={error} />;
  const name = (id: number) => prods.data?.find(p => p.id === id)?.name || `#${id}`;
  return <Page title="Reels" sub={<p className="muted small" style={{ margin: 0 }}>Everything live on Instagram. Posting a piece of Content adds it here by itself; add older ones from their link.</p>}>
    <Card title="Add from a link"><div className="row"><select value={kind} onChange={e => setKind(e.target.value)} style={{ width: "auto" }}><option value="reel">🎬 Reel</option><option value="post">🖼 Post</option></select>
      <input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://www.instagram.com/reel/…" style={{ flex: 1 }} />
      <Act className="main" run={async () => { await api("POST", "/reels/from-url", { url, kind }); setUrl(""); }} done="Added — pick its products below">+ Add</Act></div></Card>
    <div className="grid-cards">{data.map(r => <div key={r.id} className="mini">
      {r.cover ? <img className="cover" src={media(r.cover)} alt="" /> : <div className="cover" />}
      <b>{r.title || r.ig_code || "Untitled"}</b>
      <span className="muted">{KIND[r.kind]} · {fmtDay(r.posted_at)}{r.concept_id ? <> · <Link to={`/content/${r.concept_id}`}>content</Link></> : null}</span>
      <span>{r.product_ids.length ? r.product_ids.map(name).join(", ") : <span className="muted">no products</span>}</span>
      <div className="row"><a className="btn small" href={r.url} target="_blank" rel="noopener">↗</a><button className="small" onClick={() => setPick(pick === r.id ? null : r.id)}>🛍 Products</button>
        <Act className="small" run={() => api("POST", `/reels/${r.id}/refresh`, {})} done="Cover + title refreshed">↻</Act>
        {!r.concept_id && <Act className="x" confirm="Delete this reel?" run={() => api("DELETE", `/reels/${r.id}`)} done="Deleted">🗑</Act>}</div>
      {pick === r.id && <ProductPicker selected={r.product_ids} onCancel={() => setPick(null)} onSave={async ids => { await api("PATCH", `/reels/${r.id}`, { product_ids: ids }); setPick(null); toast("Saved"); }} />}
    </div>)}</div>
  </Page>;
}
