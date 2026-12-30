// One flow for every piece of content: your own ideas and a collab's reels / posts / stories. The collab parts show only when there's a deal.
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, media, useGet } from "../api";
import { Act, Card, CSTATUS, Empty, Ext, History, KIND, KV, Loading, MOVE_BTN, Page, Steps, ConceptPill, fmtDay, useDraft, useToast } from "../ui/ui";
import { ConceptRow } from "./Today";
import type { Concept, ConceptFull, ConceptStatus, Product } from "../types";

const TAGS: Record<string, string> = { gadget: "🔌 Gadget", emotion: "💖 Emotion", us: "👫 More about us" };
const FILTERS: [string, string][] = [["open", "Open"], ["idea", "Ideas"], ["planned", "Planned"], ["to_shoot", "To shoot"], ["shot", "Shot"], ["in_review", "Waiting for approval"], ["approved", "Approved"], ["posted", "Posted"], ["dropped", "Dropped"], ["all", "All"]];

export function Content() {
  const [sp, setSp] = useSearchParams(), filter = sp.get("f") || "open", from = sp.get("from") || "all";
  const { data, error } = useGet<{ items: Concept[]; counts: Record<string, number> }>(`/views/concepts?filter=${filter}&from=${from}`);
  const [q, setQ] = useState(""), [adding, setAdding] = useState(sp.get("add") === "1");
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); n.set(k, v); setSp(n); };
  const open = data ? Object.entries(data.counts).filter(([k]) => k !== "posted" && k !== "dropped").reduce((t, [, n]) => t + n, 0) : 0;
  return <Page title="Content" actions={<><input placeholder="Search…" value={q} onChange={e => setQ(e.target.value)} style={{ width: 180 }} /><button className="main" onClick={() => setAdding(!adding)}>{adding ? "Close" : "+ Idea"}</button></>}>
    {adding && <AddIdea onDone={() => setAdding(false)} />}
    <div className="row">{FILTERS.map(([k, t]) => <button key={k} className={`chip${filter === k ? " on" : ""}`} onClick={() => set("f", k)}>{t} <span className="muted">{k === "open" ? open : k === "all" ? "" : data?.counts[k] ?? 0}</span></button>)}</div>
    <div className="row">{[["all", "Everything"], ["ours", "💡 Our ideas"], ["collab", "🤝 Collab content"]].map(([k, t]) => <button key={k} className={`chip${from === k ? " on" : ""}`} onClick={() => set("from", k)}>{t}</button>)}</div>
    {!data ? <Loading error={error} /> : <div className="list">{data.items.filter(c => !q || (c.title + " " + (c.brand || "") + " " + (c.idea || "")).toLowerCase().includes(q.toLowerCase())).map(c => <ConceptRow key={c.id} c={c} />)}
      {!data.items.length && <Empty>Nothing here.</Empty>}</div>}
  </Page>;
}

function AddIdea({ onDone }: { onDone: () => void }) {
  const { d, f } = useDraft({ title: "", tag: "", kind: "reel", inspiration_url: "" }); const nav = useNavigate(); const toast = useToast();
  return <Card><form className="stack" onSubmit={async e => { e.preventDefault(); if (!d.title.trim()) return;
    try { const c = await api("POST", "/concepts", { ...d, tag: d.tag || null, inspiration_url: d.inspiration_url || null }); onDone(); nav(`/content/${c.id}`); } catch (x: any) { toast("⚠ " + x.message); } }}>
    <textarea {...f("title")} rows={2} placeholder="Got an idea? Write it down…" autoFocus required />
    <div className="row"><select {...f("kind")} style={{ width: "auto" }}><option value="reel">🎬 Reel</option><option value="post">🖼 Post</option><option value="story">📱 Story</option></select>
      <select {...f("tag")} style={{ width: "auto" }}><option value="">— No type</option>{Object.entries(TAGS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
      <input {...f("inspiration_url")} placeholder="Inspiration link (optional)" style={{ flex: 1, minWidth: 180 }} /><button className="main">💡 Save idea</button></div>
  </form></Card>;
}

interface ConceptView { concept: ConceptFull; deal: null | { id: number; brand: string; package: string | null; post_by: string | null; shoot_by: string | null; brief_script: string | null; brief_rules: string | null; requires_approval: boolean; deliverables: { kind: string; qty: number; label: string | null }[] }; products: Product[]; history: any[] }

export function ConceptPage() {
  const { id } = useParams(); const { data: v, error } = useGet<ConceptView>(`/views/concepts/${id}`); const [sp] = useSearchParams(); const nav = useNavigate();
  const [edit, setEdit] = useState<string | null>(null); const postRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (sp.get("post") === "1" && v) setTimeout(() => postRef.current?.focus(), 100); }, [sp, !!v]);
  if (!v) return <Loading error={error} />;
  const c = v.concept, deal = v.deal, kindWord = KIND[c.kind].split(" ")[1], title = deal ? c.title.replace(/^.*? · /, "") : c.title;
  const move = (to: ConceptStatus, url?: string) => api("POST", `/concepts/${c.id}/move`, { to, url });
  const save = (b: object) => api("PATCH", `/concepts/${c.id}`, b);
  const forward = c.moves.filter(m => m !== "posted" && m !== "dropped" && c.steps.indexOf(m) > c.steps.indexOf(c.status));
  const prev = c.steps[c.steps.indexOf(c.status) - 1], back = prev && c.moves.includes(prev) ? prev : undefined;
  return <Page title={<>{deal ? `${deal.brand} · ` : ""}{title} <span className="sub">· {KIND[c.kind]}</span></>} back={deal ? { to: `/deals/${deal.id}`, label: `${deal.brand} deal` } : { to: "/content", label: "Content" }}
    actions={<ConceptPill s={c.status} />}
    sub={<><Steps steps={c.steps} at={c.status} />
      <div className="row">
        {forward.map((m, i) => <Act key={m} className={i === 0 ? "ok" : ""} run={() => move(m)} done={CSTATUS[m]}>{MOVE_BTN[m] || CSTATUS[m]}</Act>)}
        {c.moves.includes("posted") && <button className={forward.length ? "" : "ok"} onClick={() => postRef.current?.focus()}>✅ Mark posted…</button>}
        {back && c.status !== "posted" && <Act run={() => move(back)} done={CSTATUS[back]}>Back to {CSTATUS[back]}</Act>}
        {c.status === "posted" && <Act confirm="Unpost it? Its reel is removed and its products hide again if nothing else shows them." run={() => api("POST", `/concepts/${c.id}/unpost`, {})} done="Not posted">↩ Not posted after all</Act>}
        {c.moves.includes("dropped") && <Act run={() => move("dropped")} done="Dropped">🗑 Drop</Act>}
        {c.status === "dropped" && <Act run={() => move("idea")} done="Back">↺ Bring back</Act>}
        <span style={{ marginLeft: "auto" }} />{c.status !== "posted" && <Act className="danger" confirm="Delete this for good?" run={async () => { await api("DELETE", `/concepts/${c.id}`); nav(deal ? `/deals/${deal.id}` : "/content"); }}>Delete</Act>}
      </div></>}>
    {deal && <Card title={`🤝 Brief from the ${deal.brand} deal`} tone="brief" right={<Link to={`/deals/${deal.id}`} className="small">Open the deal →</Link>}>
      <KV rows={[["Package", deal.package], ["Post by", deal.post_by && fmtDay(deal.post_by, true)], ["Shoot by", deal.shoot_by && fmtDay(deal.shoot_by, true)], ["Approval", deal.requires_approval ? "Brand approves before posting" : "No approval needed"],
        ["Owed", deal.deliverables.map(x => x.kind === "other" ? x.label : `${x.qty} × ${x.kind}`).join(" · ")]]} />
      {deal.brief_rules && <div><b className="small">Must-haves</b><ul style={{ margin: "4px 0" }}>{deal.brief_rules.split(/\n+/).filter(Boolean).map((x, i) => <li key={i}>☐ {x}</li>)}</ul></div>}
      {deal.brief_script && <div><b className="small">Brand's script</b><pre className="pre">{deal.brief_script}</pre></div>}
    </Card>}
    <div className="cols">
      <div className="stack">
        <Card title={`The ${kindWord.toLowerCase()}`} right={edit !== "main" && <button onClick={() => setEdit("main")}>✏️ Edit</button>}>
          {edit === "main" ? <MainForm c={c} onCancel={() => setEdit(null)} onSave={async b => { await save(b); setEdit(null); }} />
            : <KV rows={[["Idea", c.idea || c.title], ["Type", c.tag && TAGS[c.tag]], ["Inspiration", c.inspiration_url && <Ext href={c.inspiration_url} />], ["Shoot on", c.shoot_on && fmtDay(c.shoot_on, true)], ["Post on", c.post_on && fmtDay(c.post_on, true)], ["Notes", c.notes]]} />}
        </Card>
        <Card title="Script & shot plan" right={edit !== "script" && <button onClick={() => setEdit("script")}>✏️ {c.script ? "Edit" : "Write"}</button>}>
          {edit === "script" ? <ScriptForm c={c} onCancel={() => setEdit(null)} onSave={async s => { await save({ script: s }); setEdit(null); }} /> : c.script ? <pre className="pre">{c.script}</pre> : <p className="muted">Hook, scenes, props, where to shoot.</p>}
        </Card>
        <Card title={<>Products <span className="muted small">{v.products.length || ""}</span></>} right={edit !== "products" && <button onClick={() => setEdit("products")}>✏️ Pick</button>}>
          {edit === "products" ? <ProductPicker selected={c.product_ids} onCancel={() => setEdit(null)} onSave={async ids => { await save({ product_ids: ids }); setEdit(null); }} />
            : v.products.length ? <div className="list">{v.products.map(p => <div key={p.id} className="row"><img className="thumb" src={media(p.links[0]?.image)} alt="" /><b>{p.name}</b>{c.status !== "posted" && <span className="muted small">· shows on the website once this is posted</span>}</div>)}</div>
            : <p className="muted">Optional. Products show on the website when this is posted.</p>}
        </Card>
        <PostCard c={c} kindWord={kindWord} inputRef={postRef} onPost={url => move("posted", url)} onSaveDate={d => save({ post_on: d || null })} />
        <TrialsCard c={c} onSave={t => save({ trials: t })} />
      </div>
      <div className="stack"><History entity={`concept:${c.id}`} lines={v.history} note={deal ? `Also shows on the ${deal.brand} deal.` : undefined} /></div>
    </div>
  </Page>;
}

function MainForm({ c, onSave, onCancel }: { c: ConceptFull; onSave: (b: object) => Promise<void>; onCancel: () => void }) {
  const { d, f } = useDraft({ title: c.title, idea: c.idea || "", kind: c.kind, tag: c.tag || "", inspiration_url: c.inspiration_url || "", shoot_on: c.shoot_on || "", post_on: c.post_on || "", notes: c.notes || "" });
  const toast = useToast();
  return <form className="stack" onSubmit={async e => { e.preventDefault(); try { await onSave(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v === "" ? null : v]))); } catch (x: any) { toast("⚠ " + x.message); } }}>
    <label className="f">Title<input {...f("title")} required /></label>
    <label className="f">The idea<textarea {...f("idea")} rows={3} /></label>
    <div className="grid2">
      <label className="f">Kind<select {...f("kind")} disabled={c.status === "posted"}><option value="reel">🎬 Reel</option><option value="post">🖼 Post</option><option value="story">📱 Story</option></select></label>
      <label className="f">Type<select {...f("tag")}><option value="">—</option>{Object.entries(TAGS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
      <label className="f">🎥 Shoot on<input type="date" {...f("shoot_on")} /></label><label className="f">📅 Post on<input type="date" {...f("post_on")} /></label>
    </div>
    <label className="f">Inspiration link<input {...f("inspiration_url")} /></label>
    <label className="f">Notes<textarea {...f("notes")} rows={3} /></label>
    <div className="row"><button className="main">Save</button><button type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}
function ScriptForm({ c, onSave, onCancel }: { c: ConceptFull; onSave: (s: string) => Promise<void>; onCancel: () => void }) {
  const [s, setS] = useState(c.script || "");
  return <div className="stack"><textarea rows={12} value={s} onChange={e => setS(e.target.value)} placeholder={"Hook…\nScene 1…\nProps:"} /><div className="row"><Act className="main" run={() => onSave(s)} done="Script saved">Save script</Act><button onClick={onCancel}>Cancel</button></div></div>;
}

export function ProductPicker({ selected, onSave, onCancel }: { selected: number[]; onSave: (ids: number[]) => Promise<void>; onCancel: () => void }) {
  const { data } = useGet<Product[]>("/products"); const [sel, setSel] = useState<number[]>(selected), [q, setQ] = useState("");
  if (!data) return <Loading />;
  const list = [...data].sort((a, b) => +sel.includes(b.id) - +sel.includes(a.id) || b.id - a.id).filter(p => !q || p.name.toLowerCase().includes(q.toLowerCase()) || (p.brand || "").toLowerCase().includes(q.toLowerCase()));
  return <div className="ppick"><input type="search" placeholder="Search products…" value={q} onChange={e => setQ(e.target.value)} />
    <div className="ppl">{list.map(p => <label key={p.id} className="ppi"><input type="checkbox" checked={sel.includes(p.id)} onChange={e => setSel(e.target.checked ? [...sel, p.id] : sel.filter(x => x !== p.id))} /><img src={media(p.links[0]?.image)} alt="" /><span>{p.name} {p.brand && <span className="muted small">· {p.brand}</span>}</span></label>)}</div>
    <div className="row"><Act className="main" run={() => onSave(sel)} done="Products saved">Save · {sel.length} picked</Act><button onClick={onCancel}>Cancel</button></div></div>;
}

function PostCard({ c, kindWord, inputRef, onPost, onSaveDate }: { c: ConceptFull; kindWord: string; inputRef: React.RefObject<HTMLInputElement>; onPost: (url: string) => Promise<unknown>; onSaveDate: (d: string) => Promise<unknown> }) {
  const [url, setUrl] = useState(""), [day, setDay] = useState(c.post_on || "");
  if (c.status === "posted") return <Card title="✅ Posted">
    <KV rows={[["Link", c.reel && <Ext href={c.reel.url} />], ["Posted", fmtDay(c.post_on, true)], ["Website", c.kind === "reel" && c.reel ? "On Reels — its products are live" : ""]]} />
    {c.reel?.cover && <img src={media(c.reel.cover)} alt="" style={{ width: 120, borderRadius: 10 }} />}</Card>;
  return <Card title="Post">
    <div className="grid2">
      <label className="f">📅 Post on<small>shows on the calendar</small><span className="row"><input type="date" value={day} onChange={e => setDay(e.target.value)} style={{ flex: 1 }} /><Act run={() => onSaveDate(day)} done="📅 Saved">Save</Act></span></label>
      <label className="f">✅ {kindWord} link<small>needed to mark it posted</small><input ref={inputRef} value={url} onChange={e => setUrl(e.target.value)} placeholder={c.kind === "story" ? "https://www.instagram.com/stories/…" : c.kind === "post" ? "https://www.instagram.com/p/…" : "https://www.instagram.com/reel/…"} /></label>
    </div>
    {c.moves.includes("posted") ? <div className="row"><Act className="ok" run={() => onPost(url.trim())} done={`🚀 Posted${c.product_ids.length ? " — products are live" : ""}`}>✅ Mark posted</Act>
      <span className="muted small">{c.kind === "reel" ? "Adds it to Reels and puts its products on the website." : `Saves the ${kindWord.toLowerCase()}.`}</span></div>
      : <p className="muted small">{c.needs_approval ? "Get the brand's approval first (Sent for approval → Approved)." : "Move it along first."}</p>}
  </Card>;
}

function TrialsCard({ c, onSave }: { c: ConceptFull; onSave: (t: object[]) => Promise<unknown> }) {
  const [rows, setRows] = useState(c.trials.map(t => ({ url: t.url || "", day: t.day || "", note: t.note || "" }))), [edit, setEdit] = useState(false);
  return <Card title={<>Trial reels <span className="muted small">{c.trials.length || ""} · just for your record</span></>} right={!edit && <button onClick={() => setEdit(true)}>✏️ Edit</button>}>
    {!edit ? (c.trials.length ? <ul style={{ margin: 0 }}>{c.trials.map(t => <li key={t.id}>{fmtDay(t.day)} · <Ext href={t.url} /> {t.note && <span className="muted">· {t.note}</span>}</li>)}</ul> : <p className="muted">None yet.</p>)
      : <div className="stack">{rows.map((r, i) => <div key={i} className="row"><input placeholder="Link" value={r.url} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, url: e.target.value } : x))} style={{ flex: 2 }} />
        <input type="date" value={r.day} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, day: e.target.value } : x))} style={{ width: 160 }} />
        <input placeholder="Note" value={r.note} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, note: e.target.value } : x))} style={{ flex: 1 }} /><button className="x" onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button></div>)}
        <div className="row"><button onClick={() => setRows([...rows, { url: "", day: new Date().toISOString().slice(0, 10), note: "" }])}>+ Add</button>
          <Act className="main" run={async () => { await onSave(rows.map(r => ({ url: r.url || null, day: r.day || null, note: r.note || null }))); setEdit(false); }} done="Saved">Save</Act><button onClick={() => setEdit(false)}>Cancel</button></div></div>}
  </Card>;
}
