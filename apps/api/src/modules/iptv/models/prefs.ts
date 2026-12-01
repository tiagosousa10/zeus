import { z } from "zod";
export {
  defaultPrefs,
  prefsFor,
  isCategoryHidden,
  adultItemsVisible,
  orderCategories,
  LIVE_SORTS,
} from "../../../../../../packages/contracts/tv-preferences.js";
import {
  LIVE_SORTS,
  MAX_WATCHED,
} from "../../../../../../packages/contracts/tv-preferences.js";
export type {
  TVListPrefs,
  LiveSort,
} from "../../../../../../packages/contracts/tv-preferences.js";

const ids = z.array(z.string()).max(10000);
const perSection = (list: z.ZodType<string[]>) =>
  z.object({ live: list, movie: list, series: list }).strict();

export const tvListPrefs = z
  .object({
    pinned: perSection(ids.max(4)),
    order: perSection(ids),
    hidden: perSection(ids),
    shownAdult: perSection(ids),
    favorites: perSection(ids),
    // Optional so preferences saved before these existed stay valid.
    hiddenItems: perSection(ids).optional(),
    watched: z
      .record(
        z.string(),
        z.object({ at: z.number(), count: z.number() }).strict(),
      )
      .refine((r) => Object.keys(r).length <= MAX_WATCHED)
      .optional(),
    liveSort: z.enum(LIVE_SORTS).optional(),
    progress: z
      .record(
        z.string(),
        z
          .object({
            position: z.number(),
            duration: z.number(),
            updatedAt: z.number(),
          })
          .strict(),
      )
      .refine((r) => Object.keys(r).length <= 5000),
    lastChannel: z.string().optional(),
  })
  .strict();

export const tvPrefs = z
  .record(z.string(), tvListPrefs)
  .refine((r) => Object.keys(r).length <= 100);
