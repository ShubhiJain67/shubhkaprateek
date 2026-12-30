import type { Context } from "hono";
import { z, type ZodTypeAny } from "zod";

/** an error the user should see, with an HTTP status */
export class AppError extends Error {
  constructor(message: string, readonly status: 400 | 401 | 403 | 404 | 409 | 422 = 400) { super(message); }
}
export const notFound = (what: string) => new AppError(`${what} not found`, 404);

/** read + validate the JSON body */
export async function body<S extends ZodTypeAny>(c: Context, schema: S): Promise<z.infer<S>> {
  let raw: unknown; try { raw = await c.req.json(); } catch { throw new AppError("Send JSON"); }
  const r = schema.safeParse(raw);
  if (!r.success) { const i = r.error.issues[0]; throw new AppError(`${i.path.join(".") || "body"}: ${i.message}`, 422); }
  return r.data;
}
export const idParam = (c: Context, name = "id") => { const n = Number(c.req.param(name)); if (!Number.isInteger(n) || n <= 0) throw new AppError("Bad id"); return n; };

// shared field shapes
export const zDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "use YYYY-MM-DD");
export const zMoment = z.string().refine(v => !isNaN(Date.parse(v)), "not a date/time").transform(v => new Date(v).toISOString());
export const zUrl = z.string().trim().url().max(1000);
export const zText = (max = 2000) => z.string().max(max);
export const zMoney = z.number().int().min(0).max(1e9);
export const opt = <T extends ZodTypeAny>(t: T) => t.nullable().optional();
