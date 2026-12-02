import { safeFetch } from "../../../lib/safe-fetch.js";
import { getState } from "../../member/service.js";

export interface TmdbSettings {
  key: string;
  language: string;
}
export type TmdbKind = "movie" | "tv";
/** A title as TMDB lists it (trending, popular, search). */
export interface TmdbResult {
  id: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genre_ids?: number[];
  vote_average?: number;
}

const TTL = 6 * 3600_000;
const MAX_ENTRIES = 400;
const cache = new Map<string, { value: unknown; expires: number }>();
let fetcher: typeof safeFetch = safeFetch;
let clock = () => Date.now();

/** Test seam: replaces the network and the clock. */
export function setTmdbTransport(
  f?: typeof safeFetch,
  now?: () => number,
): void {
  fetcher = f ?? safeFetch;
  clock = now ?? (() => Date.now());
  cache.clear();
}

export async function tmdbSettings(
  memberId: string,
): Promise<TmdbSettings | undefined> {
  const { preferences } = await getState(memberId);
  const key = preferences?.tmdbKey;
  if (typeof key !== "string" || !/^[a-f0-9]{32}$/i.test(key)) return;
  const language =
    typeof preferences.language === "string" &&
    /^[a-z]{2}(?:-[A-Z]{2})?$/.test(preferences.language)
      ? preferences.language
      : "pt-PT";
  return { key, language };
}

export async function tmdbGet<T>(
  settings: TmdbSettings,
  path: string,
  params: Record<string, string> = {},
): Promise<T> {
  const url = new URL("https://api.themoviedb.org/3" + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("language", settings.language);
  const id = url.href;
  const hit = cache.get(id);
  if (hit && hit.expires > clock()) return hit.value as T;
  url.searchParams.set("api_key", settings.key);
  const response = await fetcher(url.href, {
    timeout: 8000,
    maxBytes: 4 * 1024 * 1024,
  });
  if (response.status === 401)
    throw Error("O TMDB recusou a chave. Confirma-a na Conta.");
  if (!response.ok) throw Error("O TMDB não respondeu. Tenta mais tarde.");
  const value = (await response.json()) as T;
  if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  cache.set(id, { value, expires: clock() + TTL });
  return value;
}

export const tmdbImage = (
  path: string | null | undefined,
  size: "w185" | "w300" | "w500" | "w1280",
) => (path ? `https://image.tmdb.org/t/p/${size}${path}` : undefined);

export const resultYear = (r: {
  release_date?: string;
  first_air_date?: string;
}) => {
  const y = Number((r.release_date || r.first_air_date || "").slice(0, 4));
  return y > 1800 ? y : undefined;
};

/** Trending, popular and top rated titles, with genre names. */
export async function tmdbLists(settings: TmdbSettings, kind: TmdbKind) {
  const page = (path: string, n: number) =>
    tmdbGet<{ results?: TmdbResult[] }>(settings, path, {
      page: String(n),
    }).then((r) => r.results ?? []);
  const [trending1, trending2, popular1, popular2, top, genres] =
    await Promise.all([
      page(`/trending/${kind}/week`, 1),
      page(`/trending/${kind}/week`, 2),
      page(`/${kind}/popular`, 1),
      page(`/${kind}/popular`, 2),
      page(`/${kind}/top_rated`, 1),
      tmdbGet<{ genres?: { id: number; name: string }[] }>(
        settings,
        `/genre/${kind}/list`,
      ),
    ]);
  return {
    trending: [...trending1, ...trending2],
    others: [...popular1, ...popular2, ...top],
    genres: new Map((genres.genres ?? []).map((g) => [g.id, g.name])),
  };
}

export function tmdbSearch(
  settings: TmdbSettings,
  kind: TmdbKind,
  query: string,
  year?: number,
) {
  return tmdbGet<{ results?: TmdbResult[] }>(settings, `/search/${kind}`, {
    query,
    include_adult: "false",
    ...(year
      ? {
          [kind === "movie" ? "primary_release_year" : "first_air_date_year"]:
            String(year),
        }
      : {}),
  }).then((r) => r.results ?? []);
}
