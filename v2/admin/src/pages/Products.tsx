import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, fileToData, media, useGet } from "../api";
import { Act, Card, Loading, Page, fmtDay, useToast } from "../ui/ui";
import type { CategoryNode, Product } from "../types";

export function Products() {
  const { id } = useParams(); const { data, error } = useGet<Product[]>("/products"); const [q, setQ] = useState(""), [show, setShow] = useState("all"); const nav = useNavigate();
  if (!data) return <Loading error={error} />;
  if (id) { const p = id === "new" ? null : data.find(x => x.id === +id); if (id !== "new" && !p) return <Loading error="That product is gone" />;
    return <Page title={p ? p.name : "New product"} back={{ to: "/products", label: "Products" }}><ProductForm p={p ?? null} onDone={nid => nav(nid ? `/products/${nid}` : "/products")} /></Page>; }
  const list = data.filter(p => (!q || (p.name + " " + (p.brand || "")).toLowerCase().includes(q.toLowerCase())) && (show === "all" || (show === "live" ? p.visible : !p.visible)));
  return <Page title="Products" actions={<><input placeholder="Search…" value={q} onChange={e => setQ(e.target.value)} style={{ width: 200 }} /><Link to="/products/new" className="btn main">+ Product</Link></>}>
    <div className="row">{[["all", `All ${data.length}`], ["live", `On the website ${data.filter(p => p.visible).length}`], ["off", `Not on it ${data.filter(p => !p.visible).length}`]].map(([k, t]) => <button key={k} className={`chip${show === k ? " on" : ""}`} onClick={() => setShow(k)}>{t}</button>)}</div>
    <div className="tablebox"><table className="table"><thead><tr><th></th><th>Product</th><th>Brand</th><th>Categories</th><th>Website</th><th>Added</th></tr></thead><tbody>
      {list.map(p => <tr key={p.id} style={{ cursor: "pointer" }} onClick={() => nav(`/products/${p.id}`)}><td><img className="thumb" src={media(p.links[0]?.image)} alt="" /></td><td><b>{p.name}</b> {p.coupon && <span className="pill">🏷️ {p.coupon.code}</span>}</td>
        <td className="small">{p.brand}</td><td className="small">{p.categories.join(", ")}</td><td className="small">{p.visible ? "✅ live" : p.hidden ? "🙈 hidden" : "⏳ waiting on its content"}</td><td className="small muted">{fmtDay(p.created_at)}</td></tr>)}
    </tbody></table></div>
  </Page>;
}

function ProductForm({ p, onDone }: { p: Product | null; onDone: (id?: number) => void }) {
  const cats = useGet<CategoryNode[]>("/categories"), brands = useGet<{ name: string }[]>("/brands"); const toast = useToast();
  const [d, setD] = useState({ name: p?.name || "", brand: p?.brand || "", hidden: p?.hidden || false, coupon_code: p?.coupon?.code || "", coupon_offer: p?.coupon?.offer || "", coupon_until: p?.coupon?.until || "",
    categories: p?.categories || [], links: p?.links.length ? p.links : [{ label: null, url: "", image: null, price: null }] });
  const set = (k: string, v: unknown) => setD(x => ({ ...x, [k]: v }));
  const link = (i: number, k: string, v: string) => set("links", d.links.map((l, j) => (j === i ? { ...l, [k]: v || null } : l)));
  const fetchDetails = async () => { const u = d.links[0]?.url; if (!u) return toast("Paste the product link first");
    try { const r = await api("POST", "/products/details", { url: u }); setD(x => ({ ...x, name: x.name || r.name, brand: x.brand || r.brand, categories: x.categories.length ? x.categories : r.categories, links: x.links.map((l, i) => (i === 0 && !l.image ? { ...l, image: r.image || null } : l)) }));
      toast(r.name || r.image ? "Filled in what the page had" : "The shop didn't share details — fill them in"); } catch (e: any) { toast("⚠ " + e.message); } };
  return <Card><form className="stack" onSubmit={async e => { e.preventDefault();
    const body = { ...d, brand: d.brand || null, coupon_code: d.coupon_code || null, coupon_offer: d.coupon_offer || null, coupon_until: d.coupon_until || null, links: d.links.filter(l => l.url) };
    try { const r = p ? await api("PATCH", `/products/${p.id}`, body) : await api("POST", "/products", body); toast("Saved"); onDone(r.id); } catch (x: any) { toast("⚠ " + x.message); } }}>
    <h3>Links <span className="muted small">(first one is the main buy link)</span></h3>
    {d.links.map((l, i) => <div key={i} className="row">{l.image ? <img className="thumb" src={media(l.image)} alt="" /> : <span className="thumb" />}
      <input placeholder="https://… buy link" value={l.url} onChange={e => link(i, "url", e.target.value)} style={{ flex: "3 1 240px" }} />
      <input placeholder="Label (colour, size…)" value={l.label || ""} onChange={e => link(i, "label", e.target.value)} style={{ flex: "1 1 120px" }} />
      <input placeholder="Photo URL" value={l.image || ""} onChange={e => link(i, "image", e.target.value)} style={{ flex: "2 1 160px" }} />
      <label className="btn">📷<input type="file" accept="image/*" hidden onChange={async e => { const f = e.target.files?.[0]; if (!f) return; try { const r = await api("POST", "/media", { data: await fileToData(f, { maxSide: 1000 }), prefix: "prod" }); link(i, "image", r.url); } catch (x: any) { toast("⚠ " + x.message); } }} /></label>
      {d.links.length > 1 && <button type="button" className="x" onClick={() => set("links", d.links.filter((_, j) => j !== i))}>✕</button>}</div>)}
    <div className="row"><button type="button" onClick={() => set("links", [...d.links, { label: null, url: "", image: null, price: null }])}>+ Another link</button><button type="button" onClick={fetchDetails}>✨ Fetch details from the link</button></div>
    <div className="grid2"><label className="f">Name<input value={d.name} onChange={e => set("name", e.target.value)} required /></label>
      <label className="f">Brand<input value={d.brand} onChange={e => set("brand", e.target.value)} list="pbrands" /><datalist id="pbrands">{brands.data?.map(b => <option key={b.name} value={b.name} />)}</datalist></label>
      <label className="f">🏷️ Own discount code<small>else the brand's code shows</small><input value={d.coupon_code} onChange={e => set("coupon_code", e.target.value)} /></label>
      <label className="f">What it gives<input value={d.coupon_offer} onChange={e => set("coupon_offer", e.target.value)} placeholder="10% off" /></label>
      <label className="f">Valid until<input type="date" value={d.coupon_until} onChange={e => set("coupon_until", e.target.value)} /></label></div>
    <label className="check"><input type="checkbox" checked={d.hidden} onChange={e => set("hidden", e.target.checked)} /> 🙈 Hide from the website <span className="muted small">(products waiting on their content hide by themselves)</span></label>
    <div><h3>Categories</h3><div className="ctree">{cats.data?.map(c => <div key={c.id} className="grp">
      {[c, ...c.sub].map((x, i) => <label key={x.id} className="check" style={i ? { paddingLeft: 18 } : { fontWeight: 700 }}><input type="checkbox" checked={d.categories.includes(x.id)} onChange={e => set("categories", e.target.checked ? [...d.categories, x.id] : d.categories.filter(y => y !== x.id))} />{x.emoji} {x.name}</label>)}</div>)}</div></div>
    <div className="row"><button className="main">{p ? "Save" : "Add product"}</button><button type="button" onClick={() => onDone(p?.id)}>Cancel</button>
      {p && <><a className="btn" href={`https://shubhkaprateek.com/product/${p.id}`} target="_blank" rel="noopener">View on site ↗</a><span style={{ marginLeft: "auto" }} /><Act className="danger" confirm={`Delete ${p.name}?`} run={async () => { await api("DELETE", `/products/${p.id}`); onDone(); }}>Delete</Act></>}</div>
  </form></Card>;
}
