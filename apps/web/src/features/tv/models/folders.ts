import type { CategoryView, Summary, TVListPrefs } from "./types";

export const FAVORITES_FOLDER = "__fav";
export const RECENT_FOLDER = "__recent";
export const isVirtualFolder = (id?: string) =>
  id === FAVORITES_FOLDER || id === RECENT_FOLDER;

/** Live folders shown to the member: Favourites and Recent first, then visible categories. */
export function liveFolders(
  summary: Summary | undefined,
  prefs: TVListPrefs,
): CategoryView[] {
  const categories =
    summary?.sections.live?.categories.filter((c) => !c.hidden) ?? [];
  const virtual = (id: string, name: string, count: number): CategoryView => ({
    id,
    name,
    count,
    pinned: false,
    hidden: false,
  });
  // Their channels live in real folders; with none visible they would be empty.
  if (!categories.length) return [];
  return [
    ...(prefs.favorites.live.length
      ? [virtual(FAVORITES_FOLDER, "Favoritos", prefs.favorites.live.length)]
      : []),
    ...(Object.keys(prefs.watched).length
      ? [
          virtual(
            RECENT_FOLDER,
            "Vistos recentemente",
            Object.keys(prefs.watched).length,
          ),
        ]
      : []),
    ...categories,
  ];
}
