// Small typed helpers over D1. SQL stays visible: no ORM.
export interface Env {
  DB: D1Database;
  LEGACY?: D1Database;
  CACHE?: KVNamespace;
  ADMIN_PASSCODE?: string;
  SITE_URL?: string;
}

export const now = () => new Date().toISOString();
/** today's date in India (the business runs on IST) */
export const today = (d = new Date()) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
export const dayOf = (v?: string | null) => (v ? String(v).slice(0, 10) : null);

export type Actor = "you" | "claude" | "job" | "website";
/** tables whose rows remember who made them (created_by) */
const TRACKED = new Set(["brands", "agencies", "pocs", "deals", "concepts", "products", "reels", "leads", "lead_steps", "job_runs", "events", "invoices", "earnings"]);

export class Db {
  constructor(readonly d1: D1Database, readonly actor: Actor = "you") {}
  async all<T = Record<string, unknown>>(sql: string, ...args: unknown[]): Promise<T[]> {
    return ((await this.d1.prepare(sql).bind(...args).all<T>()).results ?? []) as T[];
  }
  async first<T = Record<string, unknown>>(sql: string, ...args: unknown[]): Promise<T | null> {
    return (await this.d1.prepare(sql).bind(...args).first<T>()) ?? null;
  }
  async run(sql: string, ...args: unknown[]) {
    return this.d1.prepare(sql).bind(...args).run();
  }
  /** insert and return the new row id */
  async insert(table: string, row: Record<string, unknown>): Promise<number> {
    if (TRACKED.has(table) && !("created_by" in row)) row = { ...row, created_by: this.actor };
    const keys = Object.keys(row);
    const r = await this.run(`INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`, ...keys.map(k => norm(row[k])));
    return Number(r.meta.last_row_id);
  }
  /** update only the given columns */
  async update(table: string, id: number | string, patch: Record<string, unknown>, idCol = "id") {
    const keys = Object.keys(patch); if (!keys.length) return;
    await this.run(`UPDATE ${table} SET ${keys.map(k => `${k} = ?`).join(", ")} WHERE ${idCol} = ?`, ...keys.map(k => norm(patch[k])), id);
  }
  stmt(sql: string, ...args: unknown[]) { return this.d1.prepare(sql).bind(...args.map(norm)); }
  /** several statements, all-or-nothing */
  async batch(stmts: D1PreparedStatement[]) { if (stmts.length) await this.d1.batch(stmts); }
}

const norm = (v: unknown) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v);

export const json = <T>(v: unknown, d: T): T => { if (v == null || v === "") return d; try { return (JSON.parse(String(v)) ?? d) as T; } catch { return d; } };
export const slugify = (s: string) => String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
