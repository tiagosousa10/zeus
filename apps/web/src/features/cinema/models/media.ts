export type MediaType = "movie" | "series";
export type Episode = {
  id: string;
  season: number;
  episode: number;
  name?: string;
  title?: string;
  thumbnail?: string;
  overview?: string;
  released?: string;
};
export type Media = {
  id: string;
  type: MediaType;
  name: string;
  poster?: string;
  background?: string;
  logo?: string;
  description?: string;
  releaseInfo?: string;
  imdbRating?: string;
  runtime?: string;
  genres?: string[];
  cast?: string[];
  director?: string[];
  videos?: Episode[];
  trailers?: { source: string }[];
};
export type ProgressEntry = {
  id: string;
  type: MediaType;
  name: string;
  poster?: string;
  position: number;
  duration: number;
  updatedAt: string;
  season?: number;
  episode?: number;
  completed?: boolean;
};
export type Stream = {
  id?: string;
  name?: string;
  title?: string;
  description?: string;
  addon?: string;
  addonId?: string;
  addonName?: string;
  url?: string;
  infoHash?: string;
  externalUrl?: string;
  fileIdx?: number;
  behaviorHints?: { filename?: string; bingeGroup?: string };
  subtitles?: Subtitle[];
};
export type Subtitle = {
  id: string;
  url: string;
  lang: string;
  addonName?: string;
};
export type StreamResponse = {
  streams: Stream[];
  errors?: (string | { addon: string; error: string })[];
};
export const poster = (item: Pick<Media, "id" | "poster">) =>
  item.poster || `https://images.metahub.space/poster/medium/${item.id}/img`;
export const backdrop = (item: Pick<Media, "id" | "background">) =>
  item.background ||
  `https://images.metahub.space/background/medium/${item.id}/img`;
export const titleHref = (item: Pick<Media, "id" | "type">) =>
  `/titulo?${new URLSearchParams({ id: item.id, type: item.type })}`;
export function progressRatio(entry?: ProgressEntry) {
  return entry && Number.isFinite(entry.duration) && entry.duration > 0
    ? Math.min(1, Math.max(0, entry.position / entry.duration))
    : 0;
}
export function streamFacts(stream: Stream) {
  const text = [
    stream.name,
    stream.title,
    stream.description,
    stream.behaviorHints?.filename,
  ]
    .filter(Boolean)
    .join(" ");
  const quality = (
    text.match(/\b(2160p|1080p|720p|480p|4k)\b/i)?.[0] ?? ""
  ).replace(/^4k$/i, "4K");
  const sizeMatch = text.match(/([\d.]+)\s*(GB|MB)\b/i);
  const seedersMatch = text.match(/(?:👤|👥|seeders?[:\s]*)\s*(\d+)/i);
  return {
    quality,
    hdr: /\b(?:DV|DoVi|Dolby Vision)\b/i.test(text)
      ? "Dolby Vision"
      : (text.match(/HDR10\+?|HDR/i)?.[0] ?? ""),
    codec: text.match(/HEVC|H\.?265|AV1|H\.?264|x264|x265/i)?.[0] ?? "",
    size: sizeMatch ? `${sizeMatch[1]} ${sizeMatch[2]}` : "",
    bytes: sizeMatch
      ? Number(sizeMatch[1]) * (/GB/i.test(sizeMatch[2]) ? 1024 : 1)
      : 0,
    seeders: seedersMatch ? Number(seedersMatch[1]) : undefined,
    rank: /2160|4k/i.test(quality)
      ? 4
      : /1080/.test(quality)
        ? 3
        : /720/.test(quality)
          ? 2
          : /480/.test(quality)
            ? 1
            : 0,
    cached: /(?:\[RD\+\]|\[AD\+\]|\[PM\+\]|⚡|cached|em cache)/i.test(text),
  };
}
export const genreName = (genre: string) =>
  ({
    Action: "Acção",
    Adventure: "Aventura",
    Animation: "Animação",
    Biography: "Biografia",
    Comedy: "Comédia",
    Crime: "Crime",
    Documentary: "Documentário",
    Drama: "Drama",
    Family: "Família",
    Fantasy: "Fantasia",
    "Game-Show": "Concursos",
    History: "História",
    Horror: "Terror",
    Music: "Música",
    Musical: "Musical",
    Mystery: "Mistério",
    News: "Notícias",
    "Reality-TV": "Reality TV",
    Romance: "Romance",
    "Sci-Fi": "Ficção científica",
    Sport: "Desporto",
    "Talk-Show": "Talk-show",
    Thriller: "Thriller",
    War: "Guerra",
    Western: "Western",
  })[genre] || genre;
export function safeMediaURL(value?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value, location.origin);
    return ["http:", "https:"].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}
export function playbackKey(
  item: Pick<Media, "id" | "type">,
  episode?: Episode,
) {
  return episode?.id || item.id;
}
export { formatTime } from "../../../shared/player/models";
