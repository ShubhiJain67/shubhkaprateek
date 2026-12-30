// Run by `make ship`:
//   • assets/js/data.js — the website's built-in copy of GET /public/site (the page shows it instantly, and if the API is down)
//   • data/mediakit.json — backup copy of GET /public/mediakit (used by /mediakit, /collab, /ugc only if the API is down)
//   • copies mediakit.html → collab.html + ugc.html, and bumps the ?v= numbers so browsers fetch the new CSS / JS
// Products, reels, brands, categories and the media kit live in the database: edit them in the dashboard (/admin).
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const API = process.env.SKP_API || "https://skp-api.shubhkaprateek.workers.dev";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const get = async p => { const r = await fetch(API + p, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(`${p} answered ${r.status}`); return r.json(); };

try {
  const site = await get("/public/site");
  if (!Array.isArray(site.products) || !Array.isArray(site.reels)) throw new Error("unexpected answer");
  fs.writeFileSync(path.join(root, "assets/js/data.js"), `// Built by tools/build.mjs from ${API}/public/site — don't edit by hand.\nwindow.SKP_SNAPSHOT = ${JSON.stringify(site)};\n`);
  console.log(`✓ website data: ${site.products.length} products, ${site.reels.length} reels`);
} catch (e) { console.warn(`⚠ Couldn't reach the API (${e.message}) — keeping the last assets/js/data.js`); }
try {
  fs.mkdirSync(path.join(root, "data"), { recursive: true });
  fs.writeFileSync(path.join(root, "data/mediakit.json"), JSON.stringify(await get("/public/mediakit"), null, 2) + "\n");
  console.log("✓ media kit backup");
} catch (e) { console.warn(`⚠ Couldn't back up the media kit (${e.message}) — keeping the old data/mediakit.json`); }

fs.copyFileSync(path.join(root, "mediakit.html"), path.join(root, "collab.html"));
fs.copyFileSync(path.join(root, "mediakit.html"), path.join(root, "ugc.html"));
const version = Math.floor(Date.now() / 1000);
for (const f of ["index.html", "404.html"]) {
  const p = path.join(root, f);
  fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace(/(styles\.css|app\.js)\?v=\d+/g, `$1?v=${version}`));
}
console.log("✓ site built");
