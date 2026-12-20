import type { CategoryView, Programme } from "./types";

export const PAGE_SIZE = 48;

/** Rows to render for a scrolled list, with a few extra on each side. */
export function visibleRows(
  scrollTop: number,
  viewport: number,
  rowHeight: number,
  total: number,
  overscan = 6,
) {
  if (!total || rowHeight <= 0) return { start: 0, end: 0 };
  const first = Math.floor(scrollTop / rowHeight);
  const last = Math.ceil((scrollTop + viewport) / rowHeight);
  return {
    start: Math.max(0, first - overscan),
    end: Math.min(total, last + overscan),
  };
}

/** Server pages that hold rows start (inclusive) to end (exclusive). */
export function pagesForRows(start: number, end: number, size = PAGE_SIZE) {
  if (end <= start) return [];
  const pages: number[] = [];
  for (let p = Math.floor(start / size); p <= Math.floor((end - 1) / size); p++)
    pages.push(p);
  return pages;
}

/**
 * Row of the channel typed by number. Loaded channels with that number win;
 * without provider numbers the list numbers rows from 1.
 */
export function rowForNumber(
  number: number,
  loaded: ReadonlyMap<number, { number?: number }>,
  total: number,
) {
  let numbered = false;
  for (const [row, channel] of loaded) {
    if (channel.number === undefined) continue;
    numbered = true;
    if (channel.number === number) return row;
  }
  if (numbered || number < 1 || number > total) return -1;
  return number - 1;
}

/** The folder the Workspace opens on: the last one used, or the first real one. */
export function openingFolder(
  folders: CategoryView[],
  last: string | null,
  isVirtual: (id: string) => boolean,
) {
  return (
    folders.find((f) => f.id === last) ??
    folders.find((f) => !isVirtual(f.id)) ??
    folders[0]
  );
}

/** Share of a programme already aired, from 0 to 1. */
export const airedRatio = (programme: Programme, now: number) =>
  Math.min(
    1,
    Math.max(
      0,
      (now - programme.start) / Math.max(1, programme.stop - programme.start),
    ),
  );
