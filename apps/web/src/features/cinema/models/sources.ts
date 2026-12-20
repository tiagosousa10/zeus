import {
  progressRatio,
  streamFacts,
  type Episode,
  type ProgressEntry,
  type Stream,
  type StreamResponse,
} from "./media";

// No Member preference for quality exists yet.
export const DEFAULT_QUALITY = "1080p";

export function sourceKey(stream: Stream) {
  return (
    stream.infoHash ??
    [stream.addonName ?? stream.addon ?? "", stream.name, stream.title].join(
      "|",
    )
  );
}

/** Cached first, then the closest to the preferred quality, more seeders, and the last Source used for the title. */
export function pickBestSource(
  streams: Stream[],
  {
    quality = DEFAULT_QUALITY,
    lastKey,
  }: { quality?: string; lastKey?: string | null } = {},
) {
  const wanted = streamFacts({ name: quality }).rank || 3;
  const distance = (rank: number) =>
    rank === 0 ? 9 : rank <= wanted ? wanted - rank : rank - wanted + 0.5;
  return streams
    .filter((stream) => !stream.externalUrl)
    .map((stream) => ({ stream, facts: streamFacts(stream) }))
    .sort(
      (a, b) =>
        Number(b.facts.cached) - Number(a.facts.cached) ||
        distance(a.facts.rank) - distance(b.facts.rank) ||
        (b.facts.seeders ?? -1) - (a.facts.seeders ?? -1) ||
        Number(!!lastKey && sourceKey(b.stream) === lastKey) -
          Number(!!lastKey && sourceKey(a.stream) === lastKey),
    )[0]?.stream;
}

/** The requested episode, else the last one watched (or the next once it passed 95 %), else the first. */
export function chooseInitialEpisode(
  videos: Episode[],
  progress: Record<string, ProgressEntry>,
  requested?: { season: number; episode: number },
) {
  const wanted =
    requested &&
    videos.find(
      (item) =>
        item.season === requested.season && item.episode === requested.episode,
    );
  if (wanted) return wanted;
  let last = -1;
  videos.forEach((item, index) => {
    const entry = progress[item.id];
    if (
      entry &&
      (last < 0 ||
        entry.updatedAt.localeCompare(progress[videos[last].id].updatedAt) >= 0)
    )
      last = index;
  });
  if (last < 0) return videos[0];
  const entry = progress[videos[last].id];
  const finished = entry.completed || progressRatio(entry) >= 0.95;
  return (finished && videos[last + 1]) || videos[last];
}

export type AddonPip = { name: string; state: "ok" | "fail"; error?: string };

/** Add-ons that returned Sources or an error; an Add-on with no Sources and no error is not visible here. */
export function addonStatus(response?: StreamResponse) {
  const pips = new Map<string, AddonPip>();
  for (const stream of response?.streams ?? []) {
    const name = stream.addonName || stream.addon || stream.name || "Add-on";
    pips.set(name, { name, state: "ok" });
  }
  for (const error of response?.errors ?? []) {
    const [name, message] =
      typeof error === "string"
        ? [error.includes(": ") ? error.split(": ")[0] : "Add-on", error]
        : [error.addon, error.error];
    if (!pips.has(name))
      pips.set(name, { name, state: "fail", error: message });
  }
  const list = [...pips.values()];
  return {
    pips: list,
    responded: list.filter((pip) => pip.state === "ok").length,
    total: list.length,
  };
}
