import type {
  IPTVList,
  TVChannel,
  TVMovie,
  TVSeries,
} from "../../../../../../packages/contracts/iptv.js";
import { DomainError } from "../../../lib/domain-error.js";
import { getState } from "../../member/service.js";
import { NOT_AVAILABLE } from "../models/errors.js";
import { prefsFor } from "../models/prefs.js";
import { parsedTitle } from "../models/titles.js";
import { visibleItem, visibleItems, visibleTitles } from "../models/views.js";
import { cachedCatalog, cachedSeries, getCatalog, getSeries } from "./cache.js";
import { findList } from "./lists.js";

const MAX_SOURCES = 8;

export interface Source {
  listId: string;
  listName: string;
  id: string;
  name: string;
  episodeId?: string;
}

/** Channel names compared without spaces, so "RTP 1 FHD" matches "RTP1 HD". */
const channelKey = (c: TVChannel) =>
  parsedTitle(c as unknown as TVMovie).key.replace(/\s+/g, "");

/** The same channel, film or episode in the member's other lists. */
export async function findSources(
  memberId: string,
  listId: string,
  section: "live" | "movie" | "series",
  id: string,
  episodeId?: string,
): Promise<Source[]> {
  const found = await findList(memberId, listId);
  if (!found)
    throw new DomainError("not_found", { error: "Lista IPTV não encontrada." });
  const catalog = await getCatalog(memberId, found.list);
  const item = visibleItem(catalog, found.prefs, section, id) as
    TVChannel | TVMovie | TVSeries | undefined;
  if (!item) throw new DomainError("not_found", { error: NOT_AVAILABLE });
  let episode: { season: number; number: number } | undefined;
  if (section === "series") {
    const detail = await getSeries(memberId, found.list, id);
    episode = detail?.seasons
      .flatMap((s) => s.episodes)
      .find((e) => e.id === episodeId);
    if (!episode) throw new DomainError("not_found", { error: NOT_AVAILABLE });
  }
  const state = await getState(memberId);
  const others = (state.iptv as IPTVList[]).filter((l) => l.id !== listId);
  const results = await Promise.all(
    others.map(async (list): Promise<Source[]> => {
      try {
        const prefs = prefsFor(
          state as { tv?: Record<string, unknown> },
          list.id,
        );
        // Other lists are never downloaded here: only what is already cached counts.
        const other = await cachedCatalog(memberId, list);
        if (!other) return [];
        const base = { listId: list.id, listName: list.name };
        if (section === "live") {
          const channel = item as TVChannel;
          const key = channelKey(channel);
          return (visibleItems(other, prefs, "live") as TVChannel[])
            .filter(
              (c) =>
                (!!channel.epgId && c.epgId === channel.epgId) ||
                channelKey(c) === key,
            )
            .slice(0, 2)
            .map((c) => ({ ...base, id: c.id, name: c.name }));
        }
        const self = parsedTitle(item as TVMovie);
        const year = self.year ?? (item as TVMovie).year;
        const matches = visibleTitles(other, prefs, section).filter((t) => {
          const p = parsedTitle(t);
          const y = p.year ?? t.year;
          return p.key === self.key && (!year || !y || y === year);
        });
        if (section === "movie")
          return matches
            .slice(0, 2)
            .map((m) => ({ ...base, id: m.id, name: m.name }));
        for (const series of matches.slice(0, 2)) {
          const detail = await cachedSeries(memberId, list, series.id);
          const ep = detail?.seasons
            .flatMap((s) => s.episodes)
            .find(
              (e) =>
                e.season === episode!.season && e.number === episode!.number,
            );
          if (ep)
            return [
              { ...base, id: series.id, name: series.name, episodeId: ep.id },
            ];
        }
        return [];
      } catch {
        // A list that cannot be reached is simply not an alternative.
        return [];
      }
    }),
  );
  return results.flat().slice(0, MAX_SOURCES);
}
