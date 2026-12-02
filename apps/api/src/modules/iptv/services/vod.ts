import type {
  DiscoverHero,
  TMDBCandidate,
  TMDBEpisode,
  TMDBPerson,
  TVDiscover,
  TVExtra,
  TVExtraResult,
  TVMovie,
  TVSeries,
} from "../../../../../../packages/contracts/iptv.js";
import { DomainError } from "../../../lib/domain-error.js";
import { NOT_AVAILABLE } from "../models/errors.js";
import type { TVListPrefs } from "../models/prefs.js";
import {
  findInList,
  languageOf,
  parseTitle,
  titleIndex,
  versionsOf,
} from "../models/titles.js";
import { historyView, listedItem, visibleTitles } from "../models/views.js";
import { getCatalog, getMovie, getSeries } from "./cache.js";
import { findList } from "./lists.js";
import {
  resultYear,
  tmdbGet,
  tmdbImage,
  tmdbLists,
  tmdbSearch,
  tmdbSettings,
  type TmdbKind,
  type TmdbResult,
  type TmdbSettings,
} from "./tmdb.js";

type Section = "movie" | "series";
type Title = TVMovie | TVSeries;
const HERO_SIZE = 5;
const ROW_SIZE = 20;
const MAX_GENRES = 6;
const MIN_GENRE_ITEMS = 4;

async function load(memberId: string, listId: string, section: Section) {
  const found = await findList(memberId, listId);
  if (!found)
    throw new DomainError("not_found", { error: "Lista IPTV não encontrada." });
  const catalog = await getCatalog(memberId, found.list);
  const visible = visibleTitles(catalog, found.prefs, section);
  const names = new Map(
    catalog[section].categories.map((c) => [c.id, c.name] as const),
  );
  return { ...found, catalog, visible, names };
}

const kindOf = (section: Section): TmdbKind =>
  section === "movie" ? "movie" : "tv";

function matcher(
  visible: Title[],
  names: Map<string, string>,
  prefs: TVListPrefs,
) {
  const index = titleIndex(visible);
  const language = (item: Title) => languageOf(item, names);
  return (r: TmdbResult) =>
    findInList(
      index,
      [r.title ?? r.name, r.original_title ?? r.original_name],
      resultYear(r),
      prefs.versionLanguage,
      language,
    );
}

const listGenres = (item: Title) =>
  (item.genre ?? "")
    .split(/[,/|]/)
    .map((g) => g.trim())
    .filter((g) => g.length > 1)
    .slice(0, 3);

export async function discover(
  memberId: string,
  listId: string,
  section: Section,
): Promise<TVDiscover & { error?: string }> {
  const { prefs, visible, names } = await load(memberId, listId, section);
  const show = (item: Title) => listedItem(item, names) as Title;
  const recent = [...visible]
    .sort(
      (a, b) =>
        (b.added ?? 0) - (a.added ?? 0) || a.name.localeCompare(b.name, "pt"),
    )
    .slice(0, ROW_SIZE * 2);
  const byGenre = new Map<
    string,
    { name: string; items: Map<string, Title> }
  >();
  const addGenre = (name: string, item: Title) => {
    const key = name.toLocaleLowerCase("pt-PT");
    const entry = byGenre.get(key) ?? { name, items: new Map() };
    if (entry.items.size < ROW_SIZE) entry.items.set(item.id, item);
    byGenre.set(key, entry);
  };
  let hero: DiscoverHero[] = [];
  let trending: Title[] = [];
  let error: string | undefined;
  const settings = await tmdbSettings(memberId);
  if (settings)
    try {
      const lists = await tmdbLists(settings, kindOf(section));
      const match = matcher(visible, names, prefs);
      const seen = new Set<string>();
      for (const r of [...lists.trending, ...lists.others]) {
        const item = match(r);
        if (!item) continue;
        const genres = (r.genre_ids ?? []).flatMap(
          (id) => lists.genres.get(id) ?? [],
        );
        for (const g of genres) addGenre(g, item);
        if (seen.has(item.id) || !lists.trending.includes(r)) continue;
        seen.add(item.id);
        trending.push(item);
        if (hero.length < HERO_SIZE && r.backdrop_path)
          hero.push({
            item: show(item),
            backdrop: tmdbImage(r.backdrop_path, "w1280"),
            overview: r.overview || undefined,
            genres,
            rating:
              r.vote_average !== undefined
                ? Math.round(r.vote_average * 10) / 10
                : undefined,
          });
      }
      trending = trending.slice(0, ROW_SIZE);
    } catch (e) {
      error = (e as Error).message;
    }
  for (const item of visible)
    for (const g of listGenres(item)) addGenre(g, item);
  if (!hero.length)
    hero = recent
      .filter((item) => item.poster)
      .slice(0, HERO_SIZE)
      .map((item) => ({
        item: show(item),
        genres: listGenres(item),
        rating: item.rating,
      }));
  const genres = [...byGenre.values()]
    .filter((g) => g.items.size >= MIN_GENRE_ITEMS)
    .sort((a, b) => b.items.size - a.items.size)
    .slice(0, MAX_GENRES)
    .map((g) => ({ name: g.name, items: [...g.items.values()].map(show) }));
  return {
    tmdb: !!settings,
    hero,
    trending: trending.map(show),
    recent: recent.slice(0, ROW_SIZE).map(show),
    genres,
    ...(error ? { error } : {}),
  };
}

export async function versions(
  memberId: string,
  listId: string,
  section: Section,
  id: string,
) {
  const { prefs, catalog, visible } = await load(memberId, listId, section);
  const item = visible.find((i) => i.id === id);
  if (!item) throw new DomainError("not_found", { error: NOT_AVAILABLE });
  return versionsOf(
    item,
    visible,
    catalog[section].categories,
    prefs.versionLanguage,
  );
}

export async function searchTitles(
  memberId: string,
  section: Section,
  query: string,
  year?: number,
): Promise<TMDBCandidate[]> {
  const settings = await tmdbSettings(memberId);
  if (!settings) return [];
  const results = await tmdbSearch(settings, kindOf(section), query, year);
  return results.slice(0, 10).map((r) => ({
    id: r.id,
    title: r.title ?? r.name ?? "",
    year: resultYear(r),
    poster: tmdbImage(r.poster_path, "w185"),
    overview: r.overview || undefined,
  }));
}

async function findTmdbId(
  settings: TmdbSettings,
  memberId: string,
  list: Parameters<typeof getMovie>[1],
  section: Section,
  item: Title,
): Promise<number | undefined> {
  const known = Number(item.tmdbId);
  if (Number.isInteger(known) && known > 0) return known;
  if (section === "movie") {
    const detail = await getMovie(memberId, list, item.id).catch(
      () => undefined,
    );
    const fromDetail = Number(detail?.tmdbId);
    if (Number.isInteger(fromDetail) && fromDetail > 0) return fromDetail;
  }
  const parsed = parseTitle(item.name);
  const year = parsed.year ?? item.year;
  const kind = kindOf(section);
  let results = await tmdbSearch(settings, kind, parsed.title, year);
  // Lists often carry the year the provider added the title, not its release.
  if (!results.length && year)
    results = await tmdbSearch(settings, kind, parsed.title);
  return results[0]?.id;
}

interface TmdbDetail extends TmdbResult {
  genres?: { name: string }[];
  vote_count?: number;
  runtime?: number;
  episode_run_time?: number[];
  credits?: {
    cast?: { name: string; character?: string; profile_path?: string | null }[];
    crew?: { name: string; job?: string; profile_path?: string | null }[];
  };
  created_by?: { name: string; profile_path?: string | null }[];
  videos?: {
    results?: {
      site?: string;
      type?: string;
      key?: string;
      iso_639_1?: string;
    }[];
  };
  recommendations?: { results?: TmdbResult[] };
  similar?: { results?: TmdbResult[] };
  release_dates?: {
    results?: {
      iso_3166_1: string;
      release_dates?: { certification?: string }[];
    }[];
  };
  content_ratings?: { results?: { iso_3166_1: string; rating?: string }[] };
  next_episode_to_air?: {
    season_number: number;
    episode_number: number;
    air_date?: string;
  } | null;
  [season: `season/${number}`]:
    | {
        episodes?: {
          season_number: number;
          episode_number: number;
          name?: string;
          overview?: string;
          still_path?: string | null;
          air_date?: string;
        }[];
      }
    | undefined;
}

const CREW_ROLES: Record<string, string> = {
  Director: "Realização",
  Screenplay: "Argumento",
  Writer: "Argumento",
};
const COUNTRIES = ["PT", "BR", "US", "GB"];

function certification(d: TmdbDetail): string | undefined {
  for (const country of COUNTRIES) {
    const movie = d.release_dates?.results
      ?.find((r) => r.iso_3166_1 === country)
      ?.release_dates?.find((r) => r.certification)?.certification;
    const tv = d.content_ratings?.results?.find(
      (r) => r.iso_3166_1 === country && r.rating,
    )?.rating;
    if (movie || tv) return movie || tv;
  }
  return undefined;
}

function trailer(d: TmdbDetail): string | undefined {
  const videos = (d.videos?.results ?? []).filter(
    (v) => v.site === "YouTube" && v.key && /^[\w-]{6,20}$/.test(v.key),
  );
  return (
    videos.find((v) => v.type === "Trailer") ??
    videos.find((v) => v.type === "Teaser")
  )?.key;
}

function people(d: TmdbDetail): { cast: TMDBPerson[]; crew: TMDBPerson[] } {
  const cast = (d.credits?.cast ?? []).slice(0, 12).map((p) => ({
    name: p.name,
    ...(p.character ? { role: p.character } : {}),
    ...(p.profile_path ? { photo: tmdbImage(p.profile_path, "w185") } : {}),
  }));
  const crew: TMDBPerson[] = (d.created_by ?? []).map((p) => ({
    name: p.name,
    role: "Criação",
  }));
  for (const p of d.credits?.crew ?? []) {
    const role = CREW_ROLES[p.job ?? ""];
    if (role && !crew.some((c) => c.name === p.name && c.role === role))
      crew.push({ name: p.name, role });
  }
  return { cast, crew: crew.slice(0, 6) };
}

export async function extraFor(
  memberId: string,
  listId: string,
  section: Section,
  id: string,
): Promise<TVExtraResult> {
  const { list, prefs, visible, names } = await load(memberId, listId, section);
  const item = visible.find((i) => i.id === id);
  if (!item) throw new DomainError("not_found", { error: NOT_AVAILABLE });
  const chosen = prefs.tmdbMatch?.[`${section}:${id}`];
  if (chosen === 0) return { extra: null, match: "off" };
  const settings = await tmdbSettings(memberId);
  if (!settings) return { extra: null, match: "none" };
  const match: TVExtraResult["match"] = chosen ? "manual" : "auto";
  try {
    const tmdbId =
      chosen || (await findTmdbId(settings, memberId, list, section, item));
    if (!tmdbId) return { extra: null, match: "none" };
    const seasons =
      section === "series"
        ? ((await getSeries(memberId, list, id).catch(() => undefined))?.seasons
            .map((s) => s.number)
            .filter((n) => Number.isInteger(n) && n >= 0)
            .slice(0, 15) ?? [])
        : [];
    const d = await tmdbGet<TmdbDetail>(
      settings,
      `/${kindOf(section)}/${tmdbId}`,
      {
        append_to_response: [
          "credits",
          "videos",
          "recommendations",
          "similar",
          section === "movie" ? "release_dates" : "content_ratings",
          ...seasons.map((n) => `season/${n}`),
        ].join(","),
        include_video_language: `${settings.language.slice(0, 2)},en,null`,
      },
    );
    const find = matcher(visible, names, prefs);
    const related = new Map<string, Title>();
    for (const r of [
      ...(d.recommendations?.results ?? []),
      ...(d.similar?.results ?? []),
    ]) {
      const found = find(r);
      if (found && found.id !== id && related.size < 12)
        related.set(found.id, found);
    }
    const episodes: TMDBEpisode[] = seasons.flatMap((n) =>
      (d[`season/${n}`]?.episodes ?? []).map((e) => ({
        season: e.season_number,
        number: e.episode_number,
        title: e.name ?? "",
        ...(e.overview ? { overview: e.overview } : {}),
        ...(e.still_path ? { still: tmdbImage(e.still_path, "w300") } : {}),
        ...(e.air_date ? { airDate: e.air_date } : {}),
      })),
    );
    const next = d.next_episode_to_air;
    const extra: TVExtra = {
      tmdbId,
      title: d.title ?? d.name ?? item.name,
      ...(d.overview ? { overview: d.overview } : {}),
      poster: tmdbImage(d.poster_path, "w500"),
      backdrop: tmdbImage(d.backdrop_path, "w1280"),
      rating:
        d.vote_average !== undefined && d.vote_count
          ? Math.round(d.vote_average * 10) / 10
          : undefined,
      votes: d.vote_count || undefined,
      certification: certification(d),
      runtime: d.runtime || d.episode_run_time?.[0] || undefined,
      genres: (d.genres ?? []).map((g) => g.name),
      ...people(d),
      trailer: trailer(d),
      related: [...related.values()].map((r) => listedItem(r, names) as Title),
      episodes,
      ...(next
        ? {
            nextEpisode: {
              season: next.season_number,
              number: next.episode_number,
              ...(next.air_date ? { airDate: next.air_date } : {}),
            },
          }
        : {}),
    };
    return { extra, match };
  } catch (e) {
    return { extra: null, match, error: (e as Error).message };
  }
}

export async function history(memberId: string, listId: string) {
  const found = await findList(memberId, listId);
  if (!found)
    throw new DomainError("not_found", { error: "Lista IPTV não encontrada." });
  return historyView(await getCatalog(memberId, found.list), found.prefs);
}
