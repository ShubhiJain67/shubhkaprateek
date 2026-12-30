import { useEffect, useState } from "react";
import { API, api, useGet } from "../api";
import { Act, Card, Loading, Page } from "../ui/ui";
import { JsonEditor } from "../ui/JsonEditor";
import { ProductPicker } from "./Content";

export function Settings() {
  const s = useGet<Record<string, any>>("/settings"); const [site, setSite] = useState<any>(null), [terms, setTerms] = useState(""), [pick, setPick] = useState(false), [apiUrl, setApiUrl] = useState(API);
  useEffect(() => { if (s.data) { setSite(s.data.site || {}); setTerms(s.data.terms_template || ""); } }, [s.data]);
  if (!s.data || site === null) return <Loading error={s.error} />;
  const featured: number[] = s.data.featured || [];
  return <Page title="Settings">
    <Card title="⭐ Featured on the homepage" right={<button onClick={() => setPick(!pick)}>{pick ? "Close" : "✏️ Pick"}</button>}>
      {pick ? <ProductPicker selected={featured} onCancel={() => setPick(false)} onSave={async ids => { await api("PUT", "/settings/featured", ids); setPick(false); }} /> : <p className="muted" style={{ margin: 0 }}>{featured.length ? `${featured.length} product${featured.length > 1 ? "s" : ""} pinned (#${featured.join(", #")})` : "None pinned."}</p>}
    </Card>
    <Card title="🧾 Invoice details"><p className="muted small" style={{ margin: 0 }}>Your name, PAN, address and bank details are under <a href="#/me">👤 My details</a>.</p></Card>
    <Card title="📝 Terms template" right={<Act className="main" run={() => api("PUT", "/settings/terms_template", terms)} done="Saved">Save</Act>}>
      <p className="muted small" style={{ margin: 0 }}>Filled in for each deal: {"{{brand}} {{project}} {{fee}} {{payment}} {{deal_type}} {{email}} {{deliverables}}"}</p>
      <textarea rows={16} value={terms} onChange={e => setTerms(e.target.value)} />
    </Card>
    <Card title="🌐 Website" right={<Act className="main" run={() => api("PUT", "/settings/site", site)} done="Saved — live now">Save</Act>}><JsonEditor value={site} onChange={setSite} /></Card>
    <Card title="Server"><div className="row"><input value={apiUrl} onChange={e => setApiUrl(e.target.value)} style={{ flex: 1 }} />
      <button onClick={() => { localStorage.setItem("skp-api", apiUrl.replace(/\/$/, "")); location.reload(); }}>Use this address</button></div>
      <p className="muted small" style={{ margin: 0 }}>Where the dashboard's data lives. Leave as is unless you moved the API.</p></Card>
  </Page>;
}
