import { z } from "zod";

export const updateAddonInput = z.object({
  status: z.enum(["approved", "rejected"]),
});
export type UpdateAddonInputData = z.infer<typeof updateAddonInput>;
export const listStreamsInput = z.object({
  type: z.enum(["movie", "series"]),
  id: z
    .string()
    .min(1)
    .max(180)
    .regex(/^[a-zA-Z0-9:_-]+$/),
});
export type ListStreamsInputData = z.infer<typeof listStreamsInput>;
export const listSubtitlesInput = z.object({
  type: z.enum(["movie", "series"]),
  id: z
    .string()
    .min(1)
    .max(180)
    .regex(/^[a-zA-Z0-9:_-]+$/),
});
export type ListSubtitlesInputData = z.infer<typeof listSubtitlesInput>;
export const subtitleFileInput = z.object({
  url: z.url().regex(/^https?:\/\//),
  sig: z.string().max(100),
});
export const onlineSearchInput = z.object({
  query: z.string().trim().min(1).max(200),
  year: z.coerce.number().int().min(1900).max(2100).optional(),
  season: z.coerce.number().int().min(0).max(200).optional(),
  episode: z.coerce.number().int().min(0).max(5000).optional(),
  imdbId: z
    .string()
    .regex(/^tt\d{5,10}$/)
    .optional(),
  tmdbId: z
    .string()
    .regex(/^\d{1,10}$/)
    .optional(),
  languages: z
    .string()
    .regex(/^[a-z]{2}(-[a-z]{2})?(,[a-z]{2}(-[a-z]{2})?){0,5}$/)
    .default("pt-pt,pt-br,en"),
});
export const onlineFileInput = z.object({
  fileId: z.coerce.number().int().positive(),
});
export type SubtitleFileInputData = z.infer<typeof subtitleFileInput>;
