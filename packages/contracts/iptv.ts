export type ChannelTag = "HD" | "FHD/4K" | "Notícias" | "Desporto" | "Infantis";

export type Section = "live" | "movie" | "series";
export interface TVCategory {
  id: string;
  section: Section;
  name: string;
  country?: string;
  logo?: string;
  adult: boolean;
  count: number;
}
export interface TVChannel {
  id: string;
  categoryId: string;
  name: string;
  number?: number;
  logo?: string;
  epgId?: string;
  tags: ChannelTag[];
  adult: boolean;
  source?: string;
  /** Days the provider keeps for catch-up; absent when it keeps none. */
  archiveDays?: number;
  /** M3U catch-up rules; the template may carry credentials, so never public. */
  catchup?: { mode: string; days: number; source?: string };
}
export interface TVMovie {
  id: string;
  categoryId: string;
  name: string;
  poster?: string;
  year?: number;
  rating?: number;
  added?: number;
  container: string;
  adult: boolean;
  source?: string;
  genre?: string;
  tmdbId?: string;
  /** Language tag from the title or its folder, added when listed. */
  language?: string;
}
export interface TVSeries {
  id: string;
  categoryId: string;
  name: string;
  poster?: string;
  year?: number;
  rating?: number;
  added?: number;
  adult: boolean;
  episodes?: TVEpisode[];
  genre?: string;
  tmdbId?: string;
  language?: string;
}
export interface TVEpisode {
  id: string;
  season: number;
  number: number;
  title: string;
  thumb?: string;
  plot?: string;
  durationMin?: number;
  container: string;
  source?: string;
}
export interface TVMovieDetail extends TVMovie {
  backdrop?: string;
  plot?: string;
  cast: string[];
  director?: string;
  genre?: string;
  durationMin?: number;
  age?: string;
  trailer?: string;
  tmdbId?: string;
}
export interface TVSeriesDetail extends TVSeries {
  backdrop?: string;
  plot?: string;
  cast: string[];
  genre?: string;
  seasons: { number: number; name: string; episodes: TVEpisode[] }[];
}
export interface SectionData<T> {
  categories: TVCategory[];
  items: T[];
}
export interface TVCatalog {
  fetchedAt: number;
  live: SectionData<TVChannel>;
  movie: SectionData<TVMovie>;
  series: SectionData<TVSeries>;
}
export type IPTVList = {
  id: string;
  name: string;
  type: "m3u" | "xtream";
  url: string;
  username?: string;
  password?: string;
  epgUrl?: string;
  /** Extra XMLTV guides, private like the provider credentials. */
  epgSources?: string[];
  /** Channels the main guide lacks use the extra guides, in order. */
  epgFillGaps?: boolean;
};

/** The same title in another folder or language of the list. */
export interface TitleVersion {
  id: string;
  name: string;
  category: string;
  language?: string;
  year?: number;
  rating?: number;
  poster?: string;
}
export interface DiscoverHero {
  item: TVMovie | TVSeries;
  backdrop?: string;
  overview?: string;
  genres: string[];
  rating?: number;
}
export interface TVDiscover {
  /** False when the member has no TMDB key, so TMDB rows are absent. */
  tmdb: boolean;
  hero: DiscoverHero[];
  trending: (TVMovie | TVSeries)[];
  recent: (TVMovie | TVSeries)[];
  genres: { name: string; items: (TVMovie | TVSeries)[] }[];
}
export interface TMDBPerson {
  name: string;
  role?: string;
  photo?: string;
}
export interface TMDBEpisode {
  season: number;
  number: number;
  title: string;
  overview?: string;
  still?: string;
  airDate?: string;
}
export interface TVExtra {
  tmdbId: number;
  title: string;
  overview?: string;
  poster?: string;
  backdrop?: string;
  rating?: number;
  votes?: number;
  certification?: string;
  runtime?: number;
  genres: string[];
  cast: TMDBPerson[];
  crew: TMDBPerson[];
  /** YouTube video key. */
  trailer?: string;
  /** Similar titles that exist in the list. */
  related: (TVMovie | TVSeries)[];
  episodes: TMDBEpisode[];
  nextEpisode?: { season: number; number: number; airDate?: string };
}
export interface TVExtraResult {
  extra: TVExtra | null;
  /** auto: found by id or name; manual: chosen by the member; off: hidden. */
  match: "auto" | "manual" | "off" | "none";
  error?: string;
}
export interface TMDBCandidate {
  id: number;
  title: string;
  year?: number;
  poster?: string;
  overview?: string;
}
export interface HistoryEntry {
  section: "movie" | "series";
  id: string;
  name: string;
  poster?: string;
  episodeId?: string;
  position: number;
  duration: number;
  updatedAt: number;
}
