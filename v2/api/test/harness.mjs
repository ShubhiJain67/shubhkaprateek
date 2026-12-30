// Runs the real worker in Miniflare (local D1 + KV). Used by test/api.test.mjs.
//   LEGACY_SQL=path/to/legacy.sql  → the old database is loaded too, for the migration test
import { Miniflare } from "miniflare";
import { build } from "esbuild";
import { readFileSync, existsSync, readdirSync } from "node:fs";

export async function start({ legacySql } = {}) {
  await build({ entryPoints: ["src/index.ts"], bundle: true, format: "esm", platform: "neutral", outfile: ".test/worker.js", conditions: ["worker", "browser"], mainFields: ["module", "main"], logLevel: "error" });
  const mf = new Miniflare({ modules: true, scriptPath: ".test/worker.js", compatibilityDate: "2025-06-01", d1Databases: { DB: "db-" + Date.now(), LEGACY: "legacy-" + Date.now() },
    kvNamespaces: ["CACHE"], bindings: { ADMIN_PASSCODE: "test", SITE_URL: "https://shubhkaprateek.com" } });
  const db = await mf.getD1Database("DB");
  for (const f of readdirSync("migrations").sort()) await execFile(db, readFileSync(`migrations/${f}`, "utf8"));
  if (legacySql && existsSync(legacySql)) await loadLegacy(await mf.getD1Database("LEGACY"), legacySql);
  const call = async (method, path, body, headers = {}) => {
    const r = await mf.dispatchFetch("http://local" + path, { method, headers: { "Content-Type": "application/json", "X-Passcode": "test", ...headers }, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, json, text, headers: r.headers };
  };
  return { mf, db, call, api: (m, p, b) => call(m, "/api/v1" + p, b) };
}

/** run a .sql file statement by statement (comments stripped, ; at line end splits) */
async function execFile(db, sql) {
  const clean = sql.split("\n").filter(l => !/^\s*--/.test(l)).map(l => l.replace(/\s+--\s.*$/, "")).join("\n");
  const stmts = []; let cur = "", q = false;
  for (let i = 0; i < clean.length; i++) { const ch = clean[i]; cur += ch; if (ch === "'") q = !q; if (ch === ";" && !q) { if (cur.trim() !== ";") stmts.push(cur.trim()); cur = ""; } }
  if (cur.trim()) stmts.push(cur.trim());
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50).filter(s => !/^PRAGMA/i.test(s)).map(s => db.prepare(s)));
}

/** the export has photos as huge literal SQL (D1 caps a statement at 100 KB): read it with node:sqlite, insert rows with bound values */
async function loadLegacy(d1, file) {
  const { DatabaseSync } = await import("node:sqlite");
  const mem = new DatabaseSync(":memory:"); mem.exec(readFileSync(file, "utf8"));
  for (const { name, sql } of mem.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
    await d1.prepare(sql).run();
    const rows = mem.prepare(`SELECT * FROM "${name}"`).all(); if (!rows.length) continue;
    const cols = Object.keys(rows[0]), ins = `INSERT INTO "${name}" (${cols.map(c => `"${c}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`;
    for (let i = 0; i < rows.length; i += 20) await d1.batch(rows.slice(i, i + 20).map(r => d1.prepare(ins).bind(...cols.map(c => r[c]))));
  }
}
