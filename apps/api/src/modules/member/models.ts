import { tvPrefs } from "../iptv/models/prefs.js";
import type { PublicIPTVList } from "../../../../../packages/contracts/member.js";
export type {
  PublicIPTVList,
  IPTVListUpdate,
} from "../../../../../packages/contracts/member.js";
import { z } from "zod";
const httpUrl = z.url().refine((s) => /^https?:\/\//i.test(s));
export const listUpdate = z
  .object({
    id: z.string().min(1),
    name: z.string().trim().min(1).max(100),
    type: z.enum(["m3u", "xtream"]),
    url: httpUrl.optional(),
    username: z.string().optional(),
    password: z.string().optional(),
    epgUrl: z.union([httpUrl, z.literal("")]).optional(),
    // New URLs, "#n" or the masked form of a stored source (kept as is).
    epgSources: z.array(z.string().max(2048)).max(5).optional(),
    epgFillGaps: z.boolean().optional(),
    configured: z
      .object({
        url: z.boolean(),
        username: z.boolean(),
        password: z.boolean(),
        epgUrl: z.boolean(),
      })
      .optional(),
  })
  .strict();
const storedList = listUpdate
  .omit({ configured: true })
  .extend({ url: httpUrl, epgSources: z.array(httpUrl).max(5).optional() })
  .superRefine((list, ctx) => {
    if (list.type === "xtream" && (!list.username?.trim() || !list.password))
      ctx.addIssue({
        code: "custom",
        message: "Indica as credenciais da lista.",
      });
  });
export function mergeLists(previous: unknown, updates: unknown) {
  const old = z.array(z.record(z.string(), z.unknown())).parse(previous);
  const entries = z.array(listUpdate).max(100).parse(updates);
  if (new Set(entries.map((l) => l.id)).size !== entries.length)
    throw new z.ZodError([
      { code: "custom", path: ["iptv"], message: "Lista repetida." },
    ]);
  return entries.map(({ configured: _, ...entry }) => {
    const previousList = old.find((l) => l.id === entry.id);
    const kept = z.array(z.string()).catch([]).parse(previousList?.epgSources);
    // The browser only sees masked addresses, so it keeps stored ones by index.
    const epgSources = entry.epgSources?.map((source, index) => {
      if (/^https?:\/\//i.test(source)) return source;
      // Same position first: two sources may share host and path.
      const existing = source.startsWith("#")
        ? kept[Number(source.slice(1))]
        : maskedSource(kept[index] ?? "") === source
          ? kept[index]
          : kept.find((stored) => maskedSource(stored) === source);
      if (!existing)
        throw new z.ZodError([
          {
            code: "custom",
            path: ["epgSources"],
            message: "Fonte do guia inexistente.",
          },
        ]);
      return existing;
    });
    const stored = storedList.parse({
      ...previousList,
      ...entry,
      ...(epgSources ? { epgSources } : {}),
    });
    // Defaults are not stored, so lists without extra guides keep their shape.
    if (!stored.epgSources?.length) delete stored.epgSources;
    if (!stored.epgFillGaps) delete stored.epgFillGaps;
    return stored;
  });
}

/** Host and path only: guide URLs often carry provider credentials. */
export function maskedSource(url: string) {
  try {
    const parsed = new URL(url);
    // Some providers put credentials in the path: show only the file name.
    const segments = parsed.pathname.split("/").filter(Boolean);
    return (
      parsed.host +
      (segments.length > 1 ? "/…/" : "/") +
      (segments.at(-1) ?? "")
    );
  } catch {
    return "";
  }
}
/** The OpenSubtitles password never leaves the server; the client only learns it is set. */
export function publicPreferences(preferences: unknown) {
  const p = (preferences ?? {}) as Record<string, unknown>;
  const os = p.openSubtitles as Record<string, unknown> | undefined;
  if (!os || typeof os !== "object") return p;
  const { password, ...rest } = os;
  return { ...p, openSubtitles: { ...rest, passwordSet: !!password } };
}

/** Keeps the stored OpenSubtitles password when an update leaves it out. */
export function mergePreferences(previous: unknown, next: unknown) {
  const before = (previous ?? {}) as Record<string, unknown>;
  const after = { ...((next ?? {}) as Record<string, unknown>) };
  const os = after.openSubtitles as Record<string, unknown> | undefined;
  if (os && typeof os === "object") {
    const { passwordSet: _passwordSet, ...rest } = os;
    const previous = before.openSubtitles as
      Record<string, unknown> | undefined;
    // A password belongs to its username; a new user needs its own.
    after.openSubtitles =
      rest.password === undefined &&
      previous?.password &&
      rest.username &&
      rest.username === previous.username
        ? { ...rest, password: previous.password }
        : rest;
  }
  return after;
}

export function publicState<T extends { iptv: unknown }>(state: T) {
  const lists = state.iptv as Record<string, unknown>[];
  return {
    ...state,
    preferences: publicPreferences(
      (state as { preferences?: unknown }).preferences,
    ),
    iptv: lists.map((list): PublicIPTVList => ({
      id: String(list.id),
      name: String(list.name),
      type: list.type as PublicIPTVList["type"],
      configured: {
        url: !!list.url,
        username: !!list.username,
        password: !!list.password,
        epgUrl: !!list.epgUrl,
      },
      epgSources: (Array.isArray(list.epgSources) ? list.epgSources : []).map(
        (source) => maskedSource(String(source)),
      ),
      epgFillGaps: list.epgFillGaps === true,
    })),
  };
}

export const json = z.record(z.string(), z.unknown());
export type MemberPatchData = z.infer<typeof patch>;
export const patch = z
  .object({
    preferences: json.optional(),
    library: z.array(json).max(10000).optional(),
    progress: json.optional(),
    tv: tvPrefs.optional(),
    iptv: z.array(listUpdate).max(100).optional(),
    addons: z
      .array(
        z
          .object({
            id: z.string(),
            enabled: z.boolean().optional(),
            config: json.optional(),
            manifestUrl: z.url().max(4000).optional(),
          })
          .strict(),
      )
      .max(100)
      .optional(),
    onboardingDone: z.boolean().optional(),
  })
  .strict();
