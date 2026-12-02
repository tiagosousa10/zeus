import { z } from "zod";
import {
  LIVE_SORTS,
  VOD_SORTS,
  type LiveSort,
  type VodSort,
} from "../../../../../../packages/contracts/tv-preferences.js";

const SORTS = [...new Set([...LIVE_SORTS, ...VOD_SORTS])] as [
  LiveSort | VodSort,
  ...(LiveSort | VodSort)[],
];
export const sectionSchema = z.enum(["live", "movie", "series"]);
export const pageQuery = z.object({
  page: z.coerce.number().int().min(0).default(0),
  size: z.coerce.number().int().min(1).max(200).default(60),
  q: z.string().max(200).optional(),
  tag: z.string().max(40).optional(),
  anchor: z.string().max(200).optional(),
  favorites: z.enum(["0", "1"]).default("0"),
  sort: z.enum(SORTS).optional(),
  unwatched: z.enum(["0", "1"]).default("0"),
});
export type PageQuery = z.infer<typeof pageQuery>;
