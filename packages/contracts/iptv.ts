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
