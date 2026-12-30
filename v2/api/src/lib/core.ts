// Shared pieces every module uses: history (events), stored files (media), public cache.
import { Db, type Env, now } from "./db.ts";
import { AppError } from "./http.ts";

export type Entity = "deal" | "concept" | "brand" | "product" | "earning" | "reel" | "agency" | "lead";
export interface Ref { type: Entity; id: number }

// ───────────── history
export interface EventIn { on: Ref; also?: Ref | null; text: string; kind?: "system" | "status" | "note"; at?: string; files?: string[] }
export async function logEvent(db: Db, e: EventIn): Promise<number> {
  const id = await db.insert("events", { entity_type: e.on.type, entity_id: e.on.id, also_type: e.also?.type ?? null, also_id: e.also?.id ?? null,
    at: e.at ?? now(), kind: e.kind ?? "system", text: e.text.slice(0, 500), created_at: now() });
  for (const k of e.files ?? []) await db.run("INSERT OR IGNORE INTO event_files (event_id, media_key) VALUES (?, ?)", id, k);
  return id;
}
/** an entity's history: its own events + events that point at it (a concept's lines on its deal) */
export async function historyOf(db: Db, ref: Ref) {
  const rows = await db.all<{ id: number; entity_type: string; entity_id: number; at: string; kind: string; text: string; files: string | null; created_by: string | null }>(
    `SELECT e.id, e.entity_type, e.entity_id, e.at, e.kind, e.text, e.created_by, (SELECT json_group_array(media_key) FROM event_files f WHERE f.event_id = e.id) AS files
       FROM events e WHERE (e.entity_type = ? AND e.entity_id = ?) OR (e.also_type = ? AND e.also_id = ?) ORDER BY e.at DESC, e.id DESC LIMIT 500`,
    ref.type, ref.id, ref.type, ref.id);
  return rows.map(r => ({ ...r, files: (JSON.parse(r.files || "[]") as string[]).map(k => `/media/${k}`) }));
}

// ───────────── stored files (base64 in D1; ~1.4 MB each)
const MAX_FILE = 1.4e6;
export async function putMedia(db: Db, dataUrl: string, prefix: string): Promise<string> {
  const m = String(dataUrl).match(/^data:([\w/+.-]+);base64,(.+)$/s);
  if (!m) throw new AppError("That isn't a file upload");
  const mime = m[1], data = m[2], bytes = Math.floor(data.length * 0.75);
  if (!/^(image\/(jpeg|png|webp|gif|svg\+xml)|application\/pdf)$/.test(mime)) throw new AppError("Only photos and PDFs");
  if (bytes > MAX_FILE) throw new AppError("That file is too big — keep it under 1.4 MB");
  const ext = mime === "application/pdf" ? "pdf" : mime.split("/")[1].replace("svg+xml", "svg").replace("jpeg", "jpg");
  const key = `${prefix}-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
  await db.insert("media", { key, mime, bytes, data, created_at: now() });
  return key;
}
/** download an image from a link and keep our own copy (Instagram / shop image links expire); returns /media/<key> */
export async function saveImageFromUrl(db: Db, url: string, prefix: string): Promise<string> {
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15", Accept: "image/*" } });
  const type = (r.headers.get("content-type") || "").split(";")[0];
  if (!r.ok || !/^image\//.test(type)) throw new AppError("That link isn't an image (or it expired)");
  const buf = new Uint8Array(await r.arrayBuffer()); if (buf.length > MAX_FILE) throw new AppError("That image is too big");
  let bin = ""; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return `/media/${await putMedia(db, `data:${type === "image/jpg" ? "image/jpeg" : type};base64,${btoa(bin)}`, prefix)}`;
}
export async function dropMedia(db: Db, key?: string | null) { if (key) await db.run("DELETE FROM media WHERE key = ?", key); }
export async function serveMedia(db: Db, key: string): Promise<Response> {
  const r = await db.first<{ mime: string; data: string }>("SELECT mime, data FROM media WHERE key = ?", key);
  if (!r || !r.data) return new Response("Not found", { status: 404 });
  const bin = Uint8Array.from(atob(r.data), c => c.charCodeAt(0));
  return new Response(bin, { headers: { "Content-Type": r.mime, "Cache-Control": "public, max-age=31536000, immutable", "Access-Control-Allow-Origin": "*" } });
}
export const mediaUrl = (key?: string | null) => (key ? `/media/${key}` : null);

// ───────────── public cache (cleared on every write that changes what the website shows)
export const CACHE_KEYS = ["public:site", "public:mediakit"] as const;
export async function bustPublic(env: Env) { if (env.CACHE) await Promise.all(CACHE_KEYS.map(k => env.CACHE!.delete(k).catch(() => {}))); }
export async function cached(env: Env, key: string, ttl: number, build: () => Promise<unknown>): Promise<string> {
  if (env.CACHE) { const hit = await env.CACHE.get(key); if (hit) return hit; }
  const body = JSON.stringify(await build());
  if (env.CACHE) await env.CACHE.put(key, body, { expirationTtl: ttl }).catch(() => {});
  return body;
}
