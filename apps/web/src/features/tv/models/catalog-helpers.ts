import { flushSync } from "react-dom";
import { canResume } from "../../../shared/player/models";
import type { SearchEntry, TVListPrefs } from "./types";

type Progress = TVListPrefs["progress"][string];
/** Finished once 95% was watched, as the player does. */
export const isWatched = (p?: Progress) =>
  !!p && p.duration > 0 && p.position >= p.duration * 0.95;
export function recentItems<
  T extends { id: string; name: string; added?: number },
>(items: T[]): T[] {
  return [...items].sort(
    (a, b) =>
      (b.added || 0) - (a.added || 0) ||
      a.name.localeCompare(b.name, "pt") ||
      a.id.localeCompare(b.id),
  );
}
export function orderedEpisodes<
  T extends { season: number; number: number; id: string },
>(episodes: T[]): T[] {
  return [...episodes].sort(
    (a, b) =>
      a.season - b.season || a.number - b.number || a.id.localeCompare(b.id),
  );
}
export function continueItems(
  index: SearchEntry[],
  progress: TVListPrefs["progress"],
  section: "movie" | "series",
) {
  const kind = section === "movie" ? "m" : "s";
  const visible = new Map(
    index.filter((x) => x.k === kind).map((x) => [x.id, x]),
  );
  return Object.entries(progress)
    .flatMap(([key, p]) => {
      const [type, id, episodeId] = key.split(":");
      const entry = visible.get(id);
      return type === section &&
        entry &&
        p.duration > 0 &&
        canResume(p.position, p.duration) &&
        (section !== "series" || episodeId)
        ? [{ key, entry, episodeId, progress: p }]
        : [];
    })
    .sort((a, b) => b.progress.updatedAt - a.progress.updatedAt);
}
export function openWithTransition(action: () => void) {
  const doc = document as Document & {
    startViewTransition?: (fn: () => void) => unknown;
  };
  if (
    !matchMedia("(prefers-reduced-motion: reduce)").matches &&
    doc.startViewTransition
  )
    doc.startViewTransition(() => flushSync(action));
  else action();
}

export function resumePosition(progress?: Progress) {
  return progress &&
    progress.duration > 0 &&
    canResume(progress.position, progress.duration)
    ? progress.position
    : 0;
}

/** Where a series continues: the episode played last, or the next one once it was finished. */
export function nextEpisode<
  T extends { season: number; number: number; id: string },
>(
  episodes: T[],
  progress: TVListPrefs["progress"],
  seriesId: string,
): { episode: T; resume: number } | undefined {
  const ordered = orderedEpisodes(episodes);
  const saved = (e: T) => progress[`series:${seriesId}:${e.id}`];
  let last = -1;
  ordered.forEach((e, i) => {
    if (
      saved(e) &&
      (last < 0 || saved(e).updatedAt > saved(ordered[last]).updatedAt)
    )
      last = i;
  });
  if (last >= 0 && !isWatched(saved(ordered[last])))
    return {
      episode: ordered[last],
      resume: resumePosition(saved(ordered[last])),
    };
  const after =
    ordered[last + 1] ??
    ordered.find((e) => !isWatched(saved(e))) ??
    ordered[0];
  return after && { episode: after, resume: 0 };
}

/** True for list titles such as "Episódio 4" or "Série S01E04" that say nothing. */
export function isGenericEpisodeTitle(title: string, seriesName: string) {
  const rest = title
    .toLocaleLowerCase("pt-PT")
    .replace(seriesName.toLocaleLowerCase("pt-PT"), "")
    .replace(/s\d{1,2}\s*e\d{1,3}/gi, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return !rest || /^(epis[oó]dio|episode|ep)?\s*\d+$/.test(rest);
}
