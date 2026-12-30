import { Hono } from "hono";
import { Db, type Env } from "./lib/db.ts";

export type AppEnv = { Bindings: Env; Variables: { db: Db } };
export const router = () => new Hono<AppEnv>();
