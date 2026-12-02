export type {
  Section,
  TVChannel,
  TVMovie,
  TVSeries,
  TVEpisode,
  TVMovieDetail,
  TVSeriesDetail,
  TVDiscover,
  DiscoverHero,
  TVExtra,
  TVExtraResult,
  TMDBCandidate,
  TitleVersion,
  HistoryEntry,
} from "../../../../../../packages/contracts/iptv";
export type { TVListPrefs } from "../../../../../../packages/contracts/tv-preferences";
import type { Section } from "../../../../../../packages/contracts/iptv";
export interface CategoryView {
  id: string;
  name: string;
  country?: string;
  logo?: string;
  count: number;
  pinned: boolean;
  hidden: boolean;
}
export interface Summary {
  fetchedAt: number;
  sections: Partial<
    Record<
      Section,
      { categories: CategoryView[]; total: number; hiddenCount: number }
    >
  >;
}
export interface Page<T> {
  tags?: string[];
  items: T[];
  total: number;
  page: number;
  size: number;
}
export interface SearchEntry {
  k: "l" | "m" | "s";
  id: string;
  n: string;
  c: string;
}
export interface PlaybackTarget {
  section: Section;
  id: string;
  episodeId?: string;
  title?: string;
  categoryId?: string;
  start?: number;
  /** Plays in the page's preview slot instead of full screen. */
  inline?: boolean;
  /** The same content in another of the member's lists. */
  source?: Source;
  /** Lists tried for this content and how many automatic switches happened. */
  failover?: { tried: string[]; count: number };
  /** Catch-up: a past programme of an archived channel (start ms, length s). */
  catchup?: { start: number; duration: number; title: string };
}
export interface Download {
  id: string;
  listId: string;
  section: "movie" | "series";
  itemId: string;
  episodeId?: string;
  title: string;
  subtitle?: string;
  container: string;
  status: "queued" | "downloading" | "paused" | "done" | "failed";
  bytes: number;
  total?: number;
  error?: string;
  createdAt: number;
  doneAt?: number;
  hasPoster: boolean;
}
export interface Downloads {
  enabled: boolean;
  folder?: string;
  free?: number;
  used?: number;
  items: Download[];
}
export interface Source {
  listId: string;
  listName: string;
  id: string;
  name: string;
  episodeId?: string;
}
export interface Recording {
  id: string;
  listId: string;
  channelId: string;
  channelName: string;
  logo?: string;
  title: string;
  start: number;
  end: number;
  status: "scheduled" | "recording" | "completed" | "failed";
  size: number;
  error?: string;
}
export interface TVView {
  section: Section;
  categoryId?: string;
  detailId?: string;
  guide?: boolean;
  recordings?: boolean;
  /** Movies and series the member played. */
  history?: boolean;
  /** Several live channels at once. */
  multi?: boolean;
  /** Films and episodes kept on this Mac. */
  downloads?: boolean;
}
export interface Programme {
  channel?: string;
  title: string;
  start: number;
  stop: number;
  description?: string;
}

export type {
  PublicIPTVList as IPTVList,
  IPTVListUpdate,
} from "../../../../../../packages/contracts/member";
