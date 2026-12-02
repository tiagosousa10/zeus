import type { Context } from "hono";
import { z } from "zod";
import * as service from "../services/vod.js";
import { findSources } from "../services/sources.js";

const vodSection = z.enum(["movie", "series"]);
const searchQuery = z.object({
  q: z.string().trim().min(1).max(200),
  year: z.coerce.number().int().min(1800).max(2200).optional(),
});
const bad = (c: Context) => c.json({ error: "Pedido inválido." }, 400);

export const discover = async (c: Context) => {
  const section = vodSection.safeParse(c.req.param("section"));
  if (!section.success) return bad(c);
  return c.json(
    await service.discover(
      c.get("member").id,
      c.req.param("listId")!,
      section.data,
    ),
  );
};
export const searchTitles = async (c: Context) => {
  const section = vodSection.safeParse(c.req.param("section"));
  const query = searchQuery.safeParse(c.req.query());
  if (!section.success || !query.success) return bad(c);
  try {
    return c.json(
      await service.searchTitles(
        c.get("member").id,
        section.data,
        query.data.q,
        query.data.year,
      ),
    );
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
};
export const versions = (section: "movie" | "series") => async (c: Context) =>
  c.json(
    await service.versions(
      c.get("member").id,
      c.req.param("listId")!,
      section,
      c.req.param("id")!,
    ),
  );
export const extra = (section: "movie" | "series") => async (c: Context) =>
  c.json(
    await service.extraFor(
      c.get("member").id,
      c.req.param("listId")!,
      section,
      c.req.param("id")!,
    ),
  );
export const history = async (c: Context) =>
  c.json(await service.history(c.get("member").id, c.req.param("listId")!));
export const sources = async (c: Context) => {
  const section = z
    .enum(["live", "movie", "series"])
    .safeParse(c.req.param("section"));
  const episode = z
    .string()
    .max(200)
    .optional()
    .safeParse(c.req.query("episode"));
  if (!section.success || !episode.success) return bad(c);
  if (section.data === "series" && !episode.data) return bad(c);
  return c.json(
    await findSources(
      c.get("member").id,
      c.req.param("listId")!,
      section.data,
      c.req.param("id")!,
      episode.data,
    ),
  );
};
