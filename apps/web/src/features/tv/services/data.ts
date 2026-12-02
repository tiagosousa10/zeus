import type {
  PlaybackTarget,
  TVMovieDetail,
  TVSeriesDetail,
  Recording,
  TVDiscover,
  TVExtraResult,
  TMDBCandidate,
  TitleVersion,
  HistoryEntry,
  Source,
  Download,
  Downloads,
} from "../models/types";
import type { PlaybackSession } from "../models/playback-helpers";
import type { GuideGrid } from "../models/guide-helpers";
import { api } from "../../../shared/services/api";
export { ApiError } from "../../../shared/services/api";
import type {
  LiveSort,
  VodSort,
} from "../../../../../../packages/contracts/tv-preferences";
import type {
  Summary,
  Page,
  Section,
  SearchEntry,
  Programme,
} from "../models/types";
export const tvKeys = {
  list: (id: string) => ["tv", id] as const,
  summary: (id: string, visibility: string) => [
    "tv",
    id,
    "summary",
    visibility,
  ],
  page: (id: string, s: Section, c: string, p: number, v: string) => [
    "tv",
    id,
    s,
    c,
    p,
    v,
  ],
  search: (id: string, v: string) => ["tv", id, "search", v],
};
export const listPath = (id: string) => "/iptv/lists/" + encodeURIComponent(id);
export const tvAPI = {
  details: (
    id: string,
    section: Section,
    itemId: string,
    signal?: AbortSignal,
  ) =>
    api<TVMovieDetail | TVSeriesDetail>(
      `${listPath(id)}/${section}/${encodeURIComponent(itemId)}`,
      { signal },
    ),
  channelGuide: (
    id: string,
    channelId: string,
    from: number,
    to: number,
    signal?: AbortSignal,
  ) =>
    api<Programme[]>(
      `${listPath(id)}/epg/channel/${encodeURIComponent(channelId)}?from=${from}&to=${to}`,
      { signal },
    ),
  guideWindow: (
    id: string,
    window: {
      from: number;
      to: number;
      timezone: string;
      page: number;
      category: string;
      favorites: boolean;
    },
    signal?: AbortSignal,
  ) =>
    api<GuideGrid>(
      listPath(id) +
        "/epg/grid?" +
        new URLSearchParams({
          from: String(window.from),
          to: String(window.to),
          timezone: window.timezone,
          page: String(window.page),
          size: "40",
          ...(window.category ? { category: window.category } : {}),
          favorites: window.favorites ? "1" : "0",
        }),
      { signal },
    ),
  start: (
    id: string,
    target: PlaybackTarget,
    signal?: AbortSignal,
    options: { compatibility?: boolean; screen?: number } = {},
  ) =>
    api<PlaybackSession>(listPath(id) + "/play", {
      method: "POST",
      signal,
      body: JSON.stringify({
        section: target.section,
        id: target.id,
        ...(target.section === "live" && options.compatibility
          ? { compatibility: true }
          : {}),
        ...(target.section === "live" && options.screen !== undefined
          ? { screen: options.screen }
          : {}),
        ...(target.episodeId ? { episodeId: target.episodeId } : {}),
        ...(target.section === "live" && target.catchup
          ? {
              catchup: {
                start: target.catchup.start,
                duration: target.catchup.duration,
              },
            }
          : {}),
      }),
    }),
  stop: (token: string) =>
    api(`/iptv/play/${encodeURIComponent(token)}/stop`, {
      method: "POST",
      keepalive: true,
    }),
  summary: (id: string, signal?: AbortSignal) =>
    api<Summary>(listPath(id), { signal }),
  refresh: (id: string) =>
    api<Summary>(listPath(id) + "/refresh", { method: "POST" }),
  page: <T>(
    id: string,
    s: Section,
    c: string,
    p = 0,
    signal?: AbortSignal,
    filters: {
      tag?: string;
      favorites?: boolean;
      q?: string;
      anchor?: string;
      sort?: LiveSort | VodSort;
      unwatched?: boolean;
    } = {},
  ) =>
    api<Page<T>>(
      `${listPath(id)}/${s}/categories/${encodeURIComponent(c)}?page=${p}&size=48&${new URLSearchParams({ ...(filters.anchor ? { anchor: filters.anchor } : {}), ...(filters.tag ? { tag: filters.tag } : {}), ...(filters.q ? { q: filters.q } : {}), ...(filters.sort && filters.sort !== "default" ? { sort: filters.sort } : {}), ...(filters.unwatched ? { unwatched: "1" } : {}), favorites: filters.favorites ? "1" : "0" })}`,
      { signal },
    ),
  hidden: (id: string, section: Section, signal?: AbortSignal) =>
    api<{ id: string; name: string; category: string; logo?: string }[]>(
      `${listPath(id)}/${section}/hidden`,
      { signal },
    ),
  coverage: (id: string, signal?: AbortSignal) =>
    api<{ channels: number; withGuide: number }>(
      listPath(id) + "/epg/coverage",
      { signal },
    ),
  recordings: (signal?: AbortSignal) =>
    api<Recording[]>("/recordings", { signal }),
  record: (input: {
    listId: string;
    channelId: string;
    channelName: string;
    logo?: string;
    title: string;
    start: number;
    end: number;
  }) =>
    api<{ recording: Recording; warning?: string }>("/recordings", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  stopRecording: (id: string) =>
    api(`/recordings/${encodeURIComponent(id)}/stop`, { method: "POST" }),
  deleteRecording: (id: string) =>
    api(`/recordings/${encodeURIComponent(id)}`, { method: "DELETE" }),
  recordingFile: (id: string) =>
    `/api/recordings/${encodeURIComponent(id)}/file`,
  discover: (id: string, section: "movie" | "series", signal?: AbortSignal) =>
    api<TVDiscover & { error?: string }>(
      `${listPath(id)}/${section}/discover`,
      { signal },
    ),
  versions: (
    id: string,
    section: "movie" | "series",
    itemId: string,
    signal?: AbortSignal,
  ) =>
    api<TitleVersion[]>(
      `${listPath(id)}/${section}/${encodeURIComponent(itemId)}/versions`,
      { signal },
    ),
  extra: (
    id: string,
    section: "movie" | "series",
    itemId: string,
    signal?: AbortSignal,
  ) =>
    api<TVExtraResult>(
      `${listPath(id)}/${section}/${encodeURIComponent(itemId)}/extra`,
      { signal },
    ),
  tmdbSearch: (
    id: string,
    section: "movie" | "series",
    q: string,
    signal?: AbortSignal,
  ) =>
    api<TMDBCandidate[]>(
      `${listPath(id)}/${section}/tmdb-search?${new URLSearchParams({ q })}`,
      { signal },
    ),
  sources: (
    id: string,
    section: Section,
    itemId: string,
    episodeId?: string,
    signal?: AbortSignal,
  ) =>
    api<Source[]>(
      `${listPath(id)}/${section}/${encodeURIComponent(itemId)}/sources${episodeId ? `?episode=${encodeURIComponent(episodeId)}` : ""}`,
      { signal },
    ),
  downloads: (signal?: AbortSignal) => api<Downloads>("/downloads", { signal }),
  download: (input: {
    listId: string;
    section: "movie" | "series";
    id: string;
    episodeId?: string;
  }) =>
    api<Download>("/downloads", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  pauseDownload: (id: string) =>
    api<Download>(`/downloads/${encodeURIComponent(id)}/pause`, {
      method: "POST",
    }),
  resumeDownload: (id: string) =>
    api<Download>(`/downloads/${encodeURIComponent(id)}/resume`, {
      method: "POST",
    }),
  pauseAllDownloads: () =>
    api<Downloads>("/downloads/pause-all", { method: "POST" }),
  removeDownload: (id: string) =>
    api(`/downloads/${encodeURIComponent(id)}`, { method: "DELETE" }),
  downloadFile: (id: string) => `/api/downloads/${encodeURIComponent(id)}/file`,
  downloadPoster: (id: string) =>
    `/api/downloads/${encodeURIComponent(id)}/poster`,
  multi: (id: string, signal?: AbortSignal) =>
    api<{ screens: number }>(listPath(id) + "/multi", { signal }),
  history: (id: string, signal?: AbortSignal) =>
    api<HistoryEntry[]>(listPath(id) + "/history", { signal }),
  search: (id: string, signal?: AbortSignal) =>
    api<SearchEntry[]>(listPath(id) + "/search-index", { signal }),
  now: (id: string, c: string, signal?: AbortSignal) =>
    api<Record<string, { now?: Programme; next?: Programme }>>(
      listPath(id) + "/epg/now?category=" + encodeURIComponent(c),
      { signal },
    ),
};
