// ShubhKaPrateek v2 API — see ../DESIGN.md.
//   /api/v1/*   the dashboard (header X-Passcode)        /public/*   the website, media kit, brand pages, forms
//   /go/:code   tracked brand links                      /media/:key stored photos + PDFs
import { Hono } from "hono";
import { cors } from "hono/cors";
import type { AppEnv } from "./app.ts";
import { Db } from "./lib/db.ts";
import { AppError } from "./lib/http.ts";
import { serveMedia } from "./lib/core.ts";
import { brands } from "./modules/brands.ts";
import { agencies, pocs } from "./modules/agencies.ts";
import { invoices, invoicePublic } from "./modules/invoices.ts";
import { leads, jobRuns } from "./modules/leads.ts";
import { categories } from "./modules/categories.ts";
import { products } from "./modules/products.ts";
import { reels } from "./modules/reels.ts";
import { deals } from "./modules/deals.ts";
import { concepts } from "./modules/concepts.ts";
import { earnings } from "./modules/earnings.ts";
import { agreements, termsPublic } from "./modules/agreements.ts";
import { events, media, packages, settings } from "./modules/content.ts";
import { views } from "./views/views.ts";
import { goLink, publicApi } from "./public/public.ts";
import { migrateLegacy } from "./migrate-legacy.ts";

const app = new Hono<AppEnv>();

// who is calling: the dashboard ("you"), Claude in a chat (X-Actor: claude), the daily inbox job (X-Actor: job), or the public site
app.use("*", async (c, next) => {
  const h = (c.req.header("X-Actor") || "").toLowerCase(), pub = !c.req.path.startsWith("/api/");
  c.set("db", new Db(c.env.DB, pub ? "website" : h === "claude" ? "claude" : h === "job" ? "job" : "you")); await next();
});
app.use("*", cors({ origin: o => o, allowHeaders: ["Content-Type", "X-Passcode", "X-Actor"], allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"], maxAge: 86400 }));

app.onError((e, c) => {
  if (e instanceof AppError) return c.json({ error: e.message }, e.status);
  console.error(e);
  const msg = String((e as Error)?.message || e);
  if (/FOREIGN KEY/i.test(msg)) return c.json({ error: "That points at something that doesn't exist (or is still in use)" }, 409);
  if (/UNIQUE/i.test(msg)) return c.json({ error: "That already exists" }, 409);
  return c.json({ error: "Something went wrong — try again" }, 500);
});
app.notFound(c => c.json({ error: "Not found" }, 404));

// ── the dashboard
const api = new Hono<AppEnv>();
api.use("*", async (c, next) => {
  if (!c.env.ADMIN_PASSCODE) throw new AppError("No passcode set — run: npx wrangler secret put ADMIN_PASSCODE", 401);
  if (c.req.header("X-Passcode") !== c.env.ADMIN_PASSCODE) throw new AppError("Wrong passcode", 401);
  // Claude and the inbox job never delete or merge: only Shubhi does, from the dashboard
  if (c.var.db.actor !== "you" && (c.req.method === "DELETE" || /\/(merge|unpost)$/.test(c.req.path) || (c.req.method === "PUT" && c.req.path.endsWith("/categories"))))
    throw new AppError("Only Shubhi can delete or merge — do it in the dashboard", 403);
  await next();
});
api.get("/ping", c => c.json({ ok: true }));
api.route("/brands", brands).route("/agencies", agencies).route("/pocs", pocs).route("/invoices", invoices).route("/leads", leads).route("/job-runs", jobRuns).route("/categories", categories).route("/products", products).route("/reels", reels)
  .route("/deals", deals).route("/concepts", concepts).route("/earnings", earnings).route("/agreements", agreements)
  .route("/events", events).route("/media", media).route("/packages", packages).route("/settings", settings).route("/views", views);
api.post("/migrate-legacy", async c => c.json(await migrateLegacy(c.env, { dryRun: c.req.query("dry") === "1" })));
app.route("/api/v1", api);

// ── public
app.route("/public", publicApi);
app.route("/public/terms", termsPublic);
app.route("/public/invoice", invoicePublic);
app.route("/go", goLink);
app.get("/media/:key", c => serveMedia(c.var.db, c.req.param("key")));
app.get("/", c => c.text("ShubhKaPrateek API v2 is running."));

export default app;
