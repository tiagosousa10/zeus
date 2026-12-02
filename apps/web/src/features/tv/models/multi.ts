import type {
  MultiLayout,
  MultiSession,
} from "../../../../../../packages/contracts/tv-preferences";

export const SCREENS = 6;

/** Grid of each layout; the first area is the main screen where there is one. */
export const LAYOUTS: Record<
  MultiLayout,
  { count: number; columns: string; rows: string; areas: string }
> = {
  "2": { count: 2, columns: "1fr 1fr", rows: "1fr", areas: "'a b'" },
  "1+2": {
    count: 3,
    columns: "2fr 1fr",
    rows: "1fr 1fr",
    areas: "'a b' 'a c'",
  },
  "2x2": {
    count: 4,
    columns: "1fr 1fr",
    rows: "1fr 1fr",
    areas: "'a b' 'c d'",
  },
  "1+3": {
    count: 4,
    columns: "1fr 1fr 1fr",
    rows: "2fr 1fr",
    areas: "'a a a' 'b c d'",
  },
  "3x2": {
    count: 6,
    columns: "1fr 1fr 1fr",
    rows: "1fr 1fr",
    areas: "'a b c' 'd e f'",
  },
  "1+5": {
    count: 6,
    columns: "1fr 1fr 1fr",
    rows: "1fr 1fr 1fr",
    areas: "'a a b' 'a a c' 'd e f'",
  },
};
export const LAYOUT_NAMES: Record<MultiLayout, string> = {
  "2": "2 ecrãs",
  "1+2": "1 grande e 2",
  "2x2": "2×2",
  "1+3": "1 grande e 3",
  "3x2": "3×2",
  "1+5": "1 grande e 5",
};
export const AREAS = "abcdef";

export function emptySession(layout: MultiLayout = "2x2"): MultiSession {
  return { layout, screens: Array(SCREENS).fill(null), focus: 0 };
}

/** Screens shown by a layout, never more than the list allows. */
export const visibleScreens = (s: MultiSession, limit: number) =>
  Math.min(LAYOUTS[s.layout].count, Math.max(1, limit));

const normalized = (s: MultiSession): MultiSession => ({
  ...s,
  screens: Array.from({ length: SCREENS }, (_, i) => s.screens[i] ?? null),
});

/** Keeps every channel; only the screens shown change. */
export function changeLayout(s: MultiSession, layout: MultiLayout) {
  const next = normalized({ ...s, layout });
  return {
    ...next,
    focus: next.focus < LAYOUTS[layout].count ? next.focus : 0,
  };
}

export function assign(s: MultiSession, screen: number, id: string | null) {
  const next = normalized(s);
  next.screens[screen] = id;
  return next;
}

/** Swaps two screens; the sound follows the channel it was on. */
export function swap(s: MultiSession, a: number, b: number): MultiSession {
  const next = normalized(s);
  [next.screens[a], next.screens[b]] = [next.screens[b], next.screens[a]];
  const focus = s.focus === a ? b : s.focus === b ? a : s.focus;
  return { ...next, focus };
}

export const promote = (s: MultiSession, screen: number) => swap(s, screen, 0);

export function close(s: MultiSession, screen: number): MultiSession {
  return assign(s, screen, null);
}

/** Arrow keys move the focus across the grid, wrapping around. */
export function moveFocus(s: MultiSession, delta: number, shown: number) {
  return { ...s, focus: (((s.focus + delta) % shown) + shown) % shown };
}
