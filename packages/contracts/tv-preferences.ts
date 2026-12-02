import type { Section, TVCategory } from "./iptv.js";

export const LIVE_SORTS = [
  "default",
  "name",
  "number",
  "recent",
  "popular",
] as const;
export type LiveSort = (typeof LIVE_SORTS)[number];
export const VOD_SORTS = [
  "default",
  "name",
  "added",
  "rating",
  "year",
  "recent",
] as const;
export type VodSort = (typeof VOD_SORTS)[number];
export const DISCOVER_ROWS = [
  "hero",
  "continue",
  "trending",
  "recent",
  "genres",
  "folders",
] as const;
export type DiscoverRow = (typeof DISCOVER_ROWS)[number];
export const DEFAULT_DISCOVER_ROWS: DiscoverRow[] = [
  "hero",
  "continue",
  "trending",
  "recent",
  "genres",
];
export const MULTI_LAYOUTS = ["2", "1+2", "2x2", "1+3", "3x2", "1+5"] as const;
export type MultiLayout = (typeof MULTI_LAYOUTS)[number];
/** The last multi-screen session: layout, channel per screen and the one heard. */
export interface MultiSession {
  layout: MultiLayout;
  screens: (string | null)[];
  focus: number;
}
/** Most manual TMDB choices kept per list. */
export const MAX_TMDB_MATCHES = 2000;
/** Most channels a member keeps in the watch history of one list. */
export const MAX_WATCHED = 500;

export interface TVListPrefs {
  pinned: Record<Section, string[]>;
  order: Record<Section, string[]>;
  hidden: Record<Section, string[]>;
  shownAdult: Record<Section, string[]>;
  favorites: Record<Section, string[]>;
  /** Individual channels or titles the member chose to hide. */
  hiddenItems: Record<Section, string[]>;
  /** Live channels watched: last time and how many times. */
  watched: Record<string, { at: number; count: number }>;
  liveSort?: LiveSort;
  vodSort?: VodSort;
  /** Discover rows the member shows, in the fixed order of DISCOVER_ROWS. */
  discoverRows?: DiscoverRow[];
  /** TMDB title chosen by hand per "movie:id" or "series:id"; 0 hides extra info. */
  tmdbMatch?: Record<string, number>;
  /** Language whose version of a title comes first. */
  versionLanguage?: string;
  multi?: MultiSession;
  progress: Record<
    string,
    { position: number; duration: number; updatedAt: number }
  >;
  lastChannel?: string;
}

const empty = (): Record<Section, string[]> => ({
  live: [],
  movie: [],
  series: [],
});

export function defaultPrefs(): TVListPrefs {
  return {
    pinned: empty(),
    order: empty(),
    hidden: empty(),
    shownAdult: empty(),
    favorites: empty(),
    hiddenItems: empty(),
    watched: {},
    progress: {},
  };
}

export function prefsFor(
  state: { tv?: Record<string, unknown> },
  listId: string,
): TVListPrefs {
  const stored = state.tv?.[listId];
  const out = defaultPrefs();
  if (!stored || typeof stored !== "object" || Array.isArray(stored))
    return out;
  const raw = stored as Record<string, unknown>;
  for (const key of [
    "pinned",
    "order",
    "hidden",
    "shownAdult",
    "favorites",
    "hiddenItems",
  ] as const) {
    const value = raw[key];
    if (!value || typeof value !== "object") continue;
    for (const s of ["live", "movie", "series"] as const) {
      const list = (value as Record<string, unknown>)[s];
      if (
        Array.isArray(list) &&
        list.length <= 10000 &&
        list.every((id) => typeof id === "string")
      )
        out[key][s] = [...list];
    }
  }
  const progress = raw.progress;
  if (
    progress &&
    typeof progress === "object" &&
    !Array.isArray(progress) &&
    Object.keys(progress).length <= 5000
  ) {
    const entries = Object.entries(progress);
    if (
      entries.every(
        ([, p]) =>
          p &&
          typeof p === "object" &&
          !Array.isArray(p) &&
          Object.keys(p).length === 3 &&
          ["position", "duration", "updatedAt"].every(
            (key) => typeof p[key] === "number" && Number.isFinite(p[key]),
          ),
      )
    )
      out.progress = Object.fromEntries(
        entries.map(([id, p]) => [
          id,
          {
            position: p.position,
            duration: p.duration,
            updatedAt: p.updatedAt,
          },
        ]),
      );
  }
  if (typeof raw.lastChannel === "string") out.lastChannel = raw.lastChannel;
  const watched = raw.watched;
  if (watched && typeof watched === "object" && !Array.isArray(watched))
    out.watched = Object.fromEntries(
      Object.entries(watched)
        .filter(
          ([, w]) =>
            w &&
            typeof w === "object" &&
            Number.isFinite(w.at) &&
            Number.isFinite(w.count),
        )
        .slice(0, MAX_WATCHED)
        .map(([id, w]) => [id, { at: w.at, count: w.count }]),
    );
  if (LIVE_SORTS.includes(raw.liveSort as LiveSort))
    out.liveSort = raw.liveSort as LiveSort;
  if (VOD_SORTS.includes(raw.vodSort as VodSort))
    out.vodSort = raw.vodSort as VodSort;
  if (Array.isArray(raw.discoverRows))
    out.discoverRows = DISCOVER_ROWS.filter((r) =>
      (raw.discoverRows as unknown[]).includes(r),
    );
  const matches = raw.tmdbMatch;
  if (matches && typeof matches === "object" && !Array.isArray(matches))
    out.tmdbMatch = Object.fromEntries(
      Object.entries(matches)
        .filter(
          ([key, id]) =>
            /^(movie|series):/.test(key) &&
            Number.isInteger(id) &&
            (id as number) >= 0,
        )
        .slice(0, MAX_TMDB_MATCHES),
    ) as Record<string, number>;
  const multi = raw.multi as Partial<MultiSession> | undefined;
  if (
    multi &&
    MULTI_LAYOUTS.includes(multi.layout as MultiLayout) &&
    Array.isArray(multi.screens) &&
    multi.screens.length <= 6 &&
    multi.screens.every((id) => id === null || typeof id === "string") &&
    Number.isInteger(multi.focus) &&
    (multi.focus as number) >= 0 &&
    (multi.focus as number) < 6
  )
    out.multi = {
      layout: multi.layout as MultiLayout,
      screens: [...multi.screens],
      focus: multi.focus as number,
    };
  if (
    typeof raw.versionLanguage === "string" &&
    /^[A-Z]{2,3}$/.test(raw.versionLanguage)
  )
    out.versionLanguage = raw.versionLanguage;
  return out;
}

/** Records one more view of a channel, forgetting the oldest beyond the limit. */
export function recordWatched(
  watched: TVListPrefs["watched"],
  id: string,
  at: number,
): TVListPrefs["watched"] {
  const next = {
    ...watched,
    [id]: { at, count: (watched[id]?.count ?? 0) + 1 },
  };
  const ids = Object.keys(next);
  if (ids.length <= MAX_WATCHED) return next;
  ids
    .sort((a, b) => next[a].at - next[b].at)
    .slice(0, ids.length - MAX_WATCHED)
    .forEach((old) => delete next[old]);
  return next;
}

export function isCategoryHidden(c: TVCategory, p: TVListPrefs): boolean {
  if (p.hidden[c.section].includes(c.id)) return true;
  return c.adult && !p.shownAdult[c.section].includes(c.id);
}

export function adultItemsVisible(cs: TVCategory[], p: TVListPrefs): boolean {
  return cs.some((c) => c.adult && !isCategoryHidden(c, p));
}

export function orderCategories(
  cs: TVCategory[],
  p: TVListPrefs,
): (TVCategory & { pinned: boolean; hidden: boolean })[] {
  const rank = (c: TVCategory) => {
    const pin = p.pinned[c.section].indexOf(c.id);
    if (pin >= 0) return pin;
    const pos = p.order[c.section].indexOf(c.id);
    return pos >= 0 ? 1000 + pos : Number.MAX_SAFE_INTEGER;
  };
  return cs
    .map((c, i) => ({ c, i, r: rank(c) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map(({ c }) => ({
      ...c,
      pinned: p.pinned[c.section].includes(c.id),
      hidden: isCategoryHidden(c, p),
    }));
}
