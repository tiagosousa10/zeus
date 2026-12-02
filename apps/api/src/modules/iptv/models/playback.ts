import { z } from "zod";
export const playBody = z.discriminatedUnion("section", [
  z.object({
    section: z.literal("live"),
    id: z.string().min(1),
    compatibility: z.boolean().optional(),
    /** Multi-screen cell, so several channels can play at once. */
    screen: z.number().int().min(0).max(5).optional(),
    /** Catch-up: programme start (ms) and length (s), checked against the archive. */
    catchup: z
      .object({
        start: z.number().int().positive(),
        duration: z
          .number()
          .int()
          .min(60)
          .max(6 * 3600),
      })
      .optional(),
  }),
  z.object({ section: z.literal("movie"), id: z.string().min(1) }),
  z.object({
    section: z.literal("series"),
    id: z.string().min(1),
    episodeId: z.string().min(1),
  }),
]);

/** Most screens the multi-screen view shows. */
export const MAX_SCREENS = 6;

export const seekTime = z.coerce.number().finite().min(0);
export type PlaybackTarget = z.infer<typeof playBody>;
