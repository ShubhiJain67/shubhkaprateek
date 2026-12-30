import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter, NavLink, Route, Routes, Link, useLocation } from "react-router-dom";
import "./styles.css";
import { api, passcode, setUnauthorizedHandler, useGet } from "./api";
import { ToastProvider } from "./ui/ui";
import { Today } from "./pages/Today";
import { Calendar } from "./pages/Calendar";
import { Deals, DealPage, NewDeal } from "./pages/Deals";
import { Content, ConceptPage } from "./pages/Content";
import { Brands, BrandPage } from "./pages/Brands";
import { Agencies, AgencyPage } from "./pages/Agencies";
import { Invoices, InvoicePage, MyDetails } from "./pages/Invoices";
import { Leads, JobRuns, LeadPage } from "./pages/Leads";
import { Activity } from "./pages/Activity";
import { Products } from "./pages/Products";
import { Categories } from "./pages/Categories";
import { Reels } from "./pages/Reels";
import { Earnings } from "./pages/Earnings";
import { MediaKit } from "./pages/MediaKit";
import { Settings } from "./pages/Settings";

function Login({ onIn }: { onIn: () => void }) {
  const [v, setV] = useState(""), [err, setErr] = useState("");
  return <form className="login card" onSubmit={async e => { e.preventDefault(); passcode.set(v); try { await api("GET", "/ping"); onIn(); } catch (x: any) { setErr(x.message); } }}>
    <h1>ShubhKaPrateek</h1><p className="muted">Dashboard — enter your passcode.</p>
    <input type="password" autoFocus value={v} onChange={e => setV(e.target.value)} placeholder="Passcode" />
    {err && <p className="small" style={{ color: "#9b2c2c" }}>{err}</p>}
    <button className="main">Log in</button>
  </form>;
}

const NAV: [string, string, string][] = [["", "🏠 Today", ""], ["calendar", "📅 Calendar", ""], ["leads", "💬 Chats", "Work"], ["deals", "🤝 Deals", ""], ["content", "🎬 Content", ""], ["earnings", "💰 Earnings", ""], ["invoices", "🧾 Invoices", ""],
  ["agencies", "🏢 Agencies", ""], ["brands", "🏷️ Brands", "Catalogue"], ["products", "🛍 Products", ""], ["categories", "🗂 Categories", ""], ["reels", "🎞 Reels", ""], ["mediakit", "📄 Media kit", "Pages"], ["activity", "🧾 Who added what", ""], ["me", "👤 My details", ""], ["settings", "⚙️ Settings", ""]];

function Shell() {
  const [open, setOpen] = useState(false), loc = useLocation();
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [loc.pathname]);
  const t = useGet<any>("/views/today");
  const badge: Record<string, number> = { "": t.data ? t.data.overdue.length + t.data.review.length : 0, deals: t.data?.new_deals.length ?? 0, leads: (t.data?.reply_first?.length ?? 0) + (t.data?.follow_ups?.length ?? 0) };
  return <div className="app">
    <nav className={`side${open ? " open" : ""}`}>
      <Link to="/" className="logo">ShubhKaPrateek</Link>
      <button className="burger" onClick={() => setOpen(!open)} aria-label="Menu">☰</button>
      <div className="links">{NAV.map(([to, label, grp]) => <div key={to} style={{ display: "contents" }}>{grp && <div className="grp">{grp}</div>}
        <NavLink to={"/" + to} end={to === ""} className={({ isActive }) => "nl" + (isActive ? " active" : "")}>{label}{badge[to] ? <span className="n">{badge[to]}</span> : null}</NavLink></div>)}</div>
      <div className="foot"><a href="https://shubhkaprateek.com" target="_blank" rel="noopener" style={{ color: "#c9b8ad" }}>shubhkaprateek.com ↗</a>
        <button onClick={() => { passcode.set(""); location.reload(); }}>Log out</button></div>
    </nav>
    <main>
      <Routes>
        <Route path="/" element={<Today />} />
        <Route path="/calendar" element={<Calendar />} />
        <Route path="/deals" element={<Deals />} /><Route path="/deals/new" element={<NewDeal />} /><Route path="/deals/:id" element={<DealPage />} />
        <Route path="/content" element={<Content />} /><Route path="/content/:id" element={<ConceptPage />} />
        <Route path="/leads" element={<Leads />} /><Route path="/leads/runs" element={<JobRuns />} /><Route path="/leads/:id" element={<LeadPage />} /><Route path="/activity" element={<Activity />} /><Route path="/me" element={<MyDetails />} /><Route path="/invoices" element={<Invoices />} /><Route path="/invoices/:id" element={<InvoicePage />} />
        <Route path="/agencies" element={<Agencies />} /><Route path="/agencies/:id" element={<AgencyPage />} />
        <Route path="/brands" element={<Brands />} /><Route path="/brands/:id" element={<BrandPage />} />
        <Route path="/products" element={<Products />} /><Route path="/products/:id" element={<Products />} />
        <Route path="/categories" element={<Categories />} /><Route path="/reels" element={<Reels />} />
        <Route path="/earnings" element={<Earnings />} /><Route path="/mediakit" element={<MediaKit />} /><Route path="/settings" element={<Settings />} />
        <Route path="*" element={<p className="empty">Page not found. <Link to="/">Home</Link></p>} />
      </Routes>
    </main>
  </div>;
}

function App() {
  const [ok, setOk] = useState<boolean | null>(passcode.get() ? null : false);
  useEffect(() => { setUnauthorizedHandler(() => setOk(false)); if (passcode.get()) api("GET", "/ping").then(() => setOk(true)).catch(() => setOk(false)); }, []);
  if (ok === null) return <p className="empty">Loading…</p>;
  return ok ? <HashRouter><Shell /></HashRouter> : <Login onIn={() => setOk(true)} />;
}

createRoot(document.getElementById("root")!).render(<StrictMode><ToastProvider><App /></ToastProvider></StrictMode>);
