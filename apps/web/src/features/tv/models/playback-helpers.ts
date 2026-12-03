export interface PlaybackSession {
  token: string;
  type: "hls" | "mpegts" | "mp4";
  url: string;
  remux: boolean;
  compatibilityAvailable?: boolean;
  compatible?: boolean;
}
/** Pause after the last channel move before a stream opens, so fast zapping opens one. */
export const ZAP_DELAY = 700;

export const progressKey = (t: {
  section: string;
  id: string;
  episodeId?: string;
}) => `${t.section}:${t.id}${t.episodeId ? ":" + t.episodeId : ""}`;
export function playbackPosition(relative: number, base: number) {
  return Math.max(0, (Number.isFinite(relative) ? relative : 0) + base);
}
export function playbackDuration(
  native: number,
  known: number,
  base = 0,
  remux = false,
) {
  if (remux && Number.isFinite(known) && known > 0) return known;
  return Number.isFinite(native) && native > 0 ? native + base : known;
}
/** A list title without language tags, year or quality, for searching subtitles. */
export function searchableTitle(name: string) {
  const year = name.match(/[([]((?:19|20)\d{2})[)\]]/)?.[1];
  const title = name
    .replace(
      /^\s*(?:\|\s*)?[[(]?[A-Za-z]{2,4}(?:-[A-Za-z]{2})?[\])]?\s*[|:]\s*/,
      "",
    )
    .replace(/[([]\s*(?:19|20)\d{2}\s*[)\]]/g, "")
    .replace(/\b(?:4k|uhd|fhd|hd|hevc|1080p|720p|multi(?:sub)?)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return { title: title || name.trim(), year: year ? Number(year) : undefined };
}

// Starts complete in order even when a view is replaced while the POST is in flight.
let tail: Promise<unknown> = Promise.resolve();
export function serializeStart<T>(start: () => Promise<T>): Promise<T> {
  const next = tail.then(start, start);
  tail = next.catch(() => {});
  return next;
}
