// Categories: the website's tree (two levels). Saved as a whole — the editor reorders and renames in one go.
import { z } from "zod";
import { router } from "../app.ts";
import { Db, json } from "../lib/db.ts";
import { AppError, body, notFound, opt } from "../lib/http.ts";
import { bustPublic, dropMedia, mediaUrl, putMedia } from "../lib/core.ts";

export interface CategoryRow { id: string; parent_id: string | null; position: number; name: string; emoji: string | null; is_theme: number; keywords: string; cover_key: string | null }
export interface CategoryNode { id: string; name: string; emoji: string | null; theme: boolean; keywords: string[]; cover: string | null; sub: CategoryNode[] }

export async function readTree(db: Db): Promise<CategoryNode[]> {
  const rows = await db.all<CategoryRow>("SELECT * FROM categories ORDER BY position, name");
  const node = (r: CategoryRow): CategoryNode => ({ id: r.id, name: r.name, emoji: r.emoji, theme: !!r.is_theme, keywords: json(r.keywords, []), cover: mediaUrl(r.cover_key), sub: [] });
  const top = rows.filter(r => !r.parent_id).map(node);
  for (const r of rows.filter(r => r.parent_id)) top.find(t => t.id === r.parent_id)?.sub.push(node(r));
  return top;
}
export const flat = async (db: Db) => (await db.all<CategoryRow>("SELECT * FROM categories")).map(r => ({ ...r, keywords: json<string[]>(r.keywords, []) }));

const NodeIn: z.ZodType<{ id: string; name: string; emoji?: string | null; theme?: boolean; keywords?: string[]; sub?: unknown[] }> = z.lazy(() => z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/), name: z.string().trim().min(1).max(60), emoji: opt(z.string().max(8)), theme: z.boolean().optional(),
  keywords: z.array(z.string().max(60)).max(200).optional(), sub: z.array(NodeIn).max(60).optional(),
}));

export const categories = router()
  .get("/", async c => c.json(await readTree(c.var.db)))
  .put("/", async c => {   // the whole tree; covers are kept by id
    const tree = await body(c, z.array(NodeIn).max(60)), db = c.var.db;
    const seen = new Set<string>(), rows: unknown[][] = [];
    const walk = (list: any[], parent: string | null) => list.forEach((n, i) => {
      if (seen.has(n.id)) throw new AppError(`Category “${n.id}” appears twice`); seen.add(n.id);
      if (parent && n.sub?.length) throw new AppError("Only two levels of categories");
      rows.push([n.id, parent, i, n.name, n.emoji ?? null, n.theme ? 1 : 0, JSON.stringify(n.keywords ?? [])]); walk(n.sub ?? [], n.id);
    });
    walk(tree, null);
    const covers = new Map((await db.all<{ id: string; cover_key: string | null }>("SELECT id, cover_key FROM categories")).map(r => [r.id, r.cover_key]));
    const gone = [...covers.keys()].filter(id => !seen.has(id));
    await db.batch([
      db.stmt("PRAGMA defer_foreign_keys = ON"),
      ...gone.map(id => db.stmt("DELETE FROM categories WHERE id = ?", id)),
      ...rows.map(r => db.stmt(`INSERT INTO categories (id, parent_id, position, name, emoji, is_theme, keywords, cover_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET parent_id = excluded.parent_id, position = excluded.position, name = excluded.name, emoji = excluded.emoji, is_theme = excluded.is_theme, keywords = excluded.keywords`,
        ...r, covers.get(r[0] as string) ?? null)),
    ]);
    await bustPublic(c.env); return c.json(await readTree(db));
  })
  .post("/:id/cover", async c => {
    const id = c.req.param("id"), v = await body(c, z.object({ data: z.string().optional(), remove: z.boolean().optional() })), db = c.var.db;
    const r = await db.first<CategoryRow>("SELECT * FROM categories WHERE id = ?", id); if (!r) throw notFound("Category");
    const key = v.remove ? null : await putMedia(db, v.data || "", `cat-${id}`);
    await db.update("categories", id, { cover_key: key }); await dropMedia(db, r.cover_key);
    await bustPublic(c.env); return c.json({ cover: mediaUrl(key) });
  });
