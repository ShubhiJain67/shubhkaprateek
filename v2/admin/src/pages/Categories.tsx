// Edit the whole tree, then Save once. Covers save straight away.
import { useEffect, useState } from "react";
import { api, fileToData, media, useGet } from "../api";
import { Act, Card, Loading, Page, useToast } from "../ui/ui";
import type { CategoryNode } from "../types";

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
export function Categories() {
  const { data, error } = useGet<CategoryNode[]>("/categories"); const [tree, setTree] = useState<CategoryNode[] | null>(null); const toast = useToast();
  useEffect(() => { if (data) setTree(JSON.parse(JSON.stringify(data))); }, [data]);
  if (!tree) return <Loading error={error} />;
  const upd = (path: number[], p: Partial<CategoryNode>) => setTree(t => { const n = JSON.parse(JSON.stringify(t)); const node = path.length === 1 ? n[path[0]] : n[path[0]].sub[path[1]]; Object.assign(node, p); return n; });
  const mv = (list: CategoryNode[], i: number, by: number) => { const n = [...list]; const [x] = n.splice(i, 1); n.splice(Math.max(0, Math.min(n.length, i + by)), 0, x); return n; };
  const row = (c: CategoryNode, path: number[], siblings: CategoryNode[], setSib: (l: CategoryNode[]) => void) => <div key={c.id} className="row" style={{ paddingLeft: path.length > 1 ? 28 : 0 }}>
    <button type="button" className="ghost" onClick={() => setSib(mv(siblings, path[path.length - 1], -1))}>↑</button><button type="button" className="ghost" onClick={() => setSib(mv(siblings, path[path.length - 1], 1))}>↓</button>
    <input value={c.emoji || ""} onChange={e => upd(path, { emoji: e.target.value })} style={{ width: 54 }} /><input value={c.name} onChange={e => upd(path, { name: e.target.value })} style={{ width: 200, fontWeight: path.length === 1 ? 700 : 400 }} />
    <input value={c.keywords.join(", ")} onChange={e => upd(path, { keywords: e.target.value.split(",").map(s => s.trim()).filter(Boolean) })} placeholder="keywords, for auto-categorising" style={{ flex: 1, minWidth: 160 }} />
    {path.length === 1 && <label className="check small"><input type="checkbox" checked={c.theme} onChange={e => upd(path, { theme: e.target.checked })} /> theme</label>}
    {path.length === 1 && <>{c.cover && <img src={media(c.cover)} alt="" style={{ width: 34, height: 34, borderRadius: 8, objectFit: "cover" }} />}
      <label className="btn small">🖼 {c.cover ? "Change" : "Cover"}<input type="file" accept="image/*" hidden onChange={async e => { const f = e.target.files?.[0]; if (!f) return; try { await api("POST", `/categories/${c.id}/cover`, { data: await fileToData(f, { maxSide: 800 }) }); toast("Cover saved"); } catch (x: any) { toast("⚠ " + x.message); } }} /></label>
      {c.cover && <Act className="x" run={() => api("POST", `/categories/${c.id}/cover`, { remove: true })}>✕</Act>}</>}
    <button type="button" className="x" onClick={() => { if (confirm(`Remove ${c.name}?`)) setSib(siblings.filter(x => x.id !== c.id)); }}>🗑</button>
  </div>;
  return <Page title="Categories" actions={<Act className="main" run={() => api("PUT", "/categories", tree.map(c => ({ ...c, cover: undefined, sub: c.sub.map(s => ({ ...s, cover: undefined, sub: undefined })) })))} done="Categories saved">💾 Save categories</Act>}>
    <p className="muted small">Top-level order is the website's order. The first 5 themes + biggest categories show as homepage tiles (with their cover).</p>
    <Card><div className="stack">{tree.map((c, i) => <div key={c.id} className="stack" style={{ gap: 4 }}>{row(c, [i], tree, setTree)}
      {c.sub.map((s, j) => row(s, [i, j], c.sub, l => upd([i], { sub: l })))}
      <button type="button" className="ghost small" style={{ marginLeft: 28, justifySelf: "start" }} onClick={() => { const n = prompt(`New sub-category in ${c.name}`); if (n) upd([i], { sub: [...c.sub, { id: slug(n), name: n, emoji: null, theme: false, keywords: [], cover: null, sub: [] }] }); }}>+ sub-category</button></div>)}
      <button type="button" onClick={() => { const n = prompt("New category"); if (n) setTree([...tree, { id: slug(n), name: n, emoji: null, theme: false, keywords: [], cover: null, sub: [] }]); }}>+ Category</button></div></Card>
  </Page>;
}
