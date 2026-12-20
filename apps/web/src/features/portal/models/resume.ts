import { prefsFor } from "../../../../../../packages/contracts/tv-preferences";
import type { PublicIPTVList } from "../../../../../../packages/contracts/member";
import { progressRatio, type ProgressEntry } from "../../cinema/models/media";

/** Titles started and not finished, most recent first (same rule as Cinema). */
export function titlesInProgress(
  progress: Record<string, unknown> = {},
  limit = 4,
): ProgressEntry[] {
  return Object.values(progress)
    .filter(
      (p): p is ProgressEntry =>
        !!p &&
        typeof p === "object" &&
        typeof (p as ProgressEntry).id === "string" &&
        typeof (p as ProgressEntry).name === "string" &&
        typeof (p as ProgressEntry).updatedAt === "string" &&
        (p as ProgressEntry).position > 0 &&
        !(p as ProgressEntry).completed &&
        progressRatio(p as ProgressEntry) < 0.95,
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit);
}

/** The channel the TV reopens with "last=1": the chosen list, else the first. */
export function lastChannel(
  state: { iptv?: PublicIPTVList[]; tv?: Record<string, unknown> },
  chosenList = "",
): { listName: string } | null {
  const lists = state.iptv ?? [];
  const list = lists.find((l) => l.id === chosenList) || lists[0];
  if (!list || !prefsFor({ tv: state.tv }, list.id).lastChannel) return null;
  return { listName: list.name };
}
