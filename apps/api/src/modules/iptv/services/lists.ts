import { getState } from "../../member/service.js";
import { prefsFor } from "../models/prefs.js";
import type { IPTVList } from "../../../../../../packages/contracts/iptv.js";
export async function findList(userId: string, listId: string) {
  const state = await getState(userId);
  const list = (state.iptv as IPTVList[]).find((list) => list.id === listId);
  return list
    ? {
        list,
        prefs: prefsFor(state as { tv?: Record<string, unknown> }, listId),
        guideHours: guideHours(state.preferences),
      }
    : undefined;
}

/** How often the member wants the XMLTV guides read again. */
export const GUIDE_HOURS = [1, 6, 12, 24] as const;
export function guideHours(preferences: unknown): number {
  const value = (preferences as { epgRefreshHours?: unknown } | undefined)
    ?.epgRefreshHours;
  return GUIDE_HOURS.includes(value as (typeof GUIDE_HOURS)[number])
    ? (value as number)
    : 1;
}
