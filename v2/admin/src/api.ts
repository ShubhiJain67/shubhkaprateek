// Talks to the v2 API. Every page reads one /views/* endpoint; every change calls one endpoint, then the pages re-read.
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

export const API = (localStorage.getItem("skp-api") || "https://skp-api.shubhkaprateek.workers.dev").replace(/\/$/, "");
const PASS_KEY = "skp-admin-pass";
export const passcode = { get: () => localStorage.getItem(PASS_KEY) || "", set: (v: string) => (v ? localStorage.setItem(PASS_KEY, v) : localStorage.removeItem(PASS_KEY)) };
/** /media/<key> → full URL; other URLs as they are */
export const media = (u?: string | null) => (u ? (u.startsWith("/media/") ? API + u : u) : "");

export class ApiError extends Error { constructor(message: string, readonly status: number) { super(message); } }

// a global "something changed" counter: every successful write bumps it, every open page re-reads
let version = 0; const subs = new Set<() => void>();
const bump = () => { version++; subs.forEach(f => f()); };
const useVersion = () => useSyncExternalStore(f => (subs.add(f), () => subs.delete(f)), () => version);

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (f: () => void) => { onUnauthorized = f; };

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(API + "/api/v1" + path, { method, headers: { "Content-Type": "application/json", "X-Passcode": passcode.get() }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: "No answer from the server" }));
  if (r.status === 401) { onUnauthorized(); throw new ApiError(j.error || "Log in again", 401); }
  if (!r.ok) throw new ApiError(j.error || "Something went wrong", r.status);
  if (method !== "GET") bump();
  return j as T;
}

/** read once, re-read whenever anything is saved */
export function useGet<T = any>(path: string | null) {
  const v = useVersion();
  const [state, set] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  useEffect(() => {
    if (!path) return; let live = true;
    set(s => ({ ...s, loading: true }));
    api<T>("GET", path).then(data => live && set({ data, error: null, loading: false })).catch(e => live && set(s => ({ ...s, error: e.message, loading: false })));
    return () => { live = false; };
  }, [path, v]);
  const reload = useCallback(() => bump(), []);
  return { ...state, reload };
}

/** read a file chosen in an <input type=file> as a data URL; photos are shrunk to ~1600px JPEG */
export async function fileToData(f: File, { maxSide = 1600 } = {}): Promise<string> {
  if (/pdf/i.test(f.type) || /\.pdf$/i.test(f.name)) {
    if (f.size > 1.4e6) throw new Error("That PDF is too big — keep it under 1.4 MB");
    return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error("Couldn't read the file")); r.readAsDataURL(f); });
  }
  const url = URL.createObjectURL(f);
  try {
    const im = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("Couldn't read that photo (iPhone HEIC? export it as JPEG)")); i.src = url; });
    const s = Math.min(1, maxSide / Math.max(im.width, im.height)), c = document.createElement("canvas");
    c.width = Math.round(im.width * s); c.height = Math.round(im.height * s); c.getContext("2d")!.drawImage(im, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.85);
  } finally { URL.revokeObjectURL(url); }
}
