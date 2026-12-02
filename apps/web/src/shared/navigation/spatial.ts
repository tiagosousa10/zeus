export type Direction = "up" | "down" | "left" | "right";
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const FOCUSABLE =
  'a[href],button:not(:disabled),input:not(:disabled):not([type="hidden"]),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])';

/**
 * The best target in a direction: it must lie that way, and closeness along
 * the direction counts less than drifting sideways, so rows and columns win.
 */
export function nextInDirection<T>(
  from: Box,
  candidates: { item: T; box: Box }[],
  direction: Direction,
): T | undefined {
  const cx = from.left + from.width / 2,
    cy = from.top + from.height / 2;
  let best: { item: T; score: number } | undefined;
  for (const { item, box } of candidates) {
    const x = box.left + box.width / 2,
      y = box.top + box.height / 2;
    const forward =
      direction === "right"
        ? box.left - (from.left + from.width)
        : direction === "left"
          ? from.left - (box.left + box.width)
          : direction === "down"
            ? box.top - (from.top + from.height)
            : from.top - (box.top + box.height);
    // Overlapping boxes still count when their centre is clearly that way.
    const ahead =
      direction === "right"
        ? x > cx + 1
        : direction === "left"
          ? x < cx - 1
          : direction === "down"
            ? y > cy + 1
            : y < cy - 1;
    if (!ahead || forward < -Math.min(from.width, from.height) / 2) continue;
    const side =
      direction === "left" || direction === "right"
        ? Math.abs(y - cy)
        : Math.abs(x - cx);
    const score = Math.max(0, forward) + side * 2;
    if (!best || score < best.score) best = { item, score };
  }
  return best?.item;
}

const visible = (el: HTMLElement) => {
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return false;
  const style = getComputedStyle(el);
  return style.visibility !== "hidden" && !el.closest("[inert]");
};

/** The topmost open dialog keeps focus inside it. */
export function navigationScope(doc: Document = document): ParentNode {
  const dialogs = Array.from(
    doc.querySelectorAll<HTMLElement>('[role="dialog"],dialog[open]'),
  ).filter(visible);
  return dialogs.at(-1) ?? doc;
}

export function focusables(scope: ParentNode): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    visible,
  );
}

export function moveFocus(direction: Direction, doc: Document = document) {
  const scope = navigationScope(doc);
  const items = focusables(scope);
  const current = doc.activeElement as HTMLElement | null;
  if (!current || current === doc.body || !items.includes(current)) {
    const first = items.find((el) => el.closest("main")) ?? items[0];
    first?.focus({ preventScroll: false });
    return !!first;
  }
  const target = nextInDirection(
    current.getBoundingClientRect(),
    items
      .filter((el) => el !== current)
      .map((item) => ({ item, box: item.getBoundingClientRect() })),
    direction,
  );
  if (!target) return false;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "nearest", inline: "nearest" });
  return true;
}

const SECTIONS = "header,nav,main,section,aside,[role=region],[role=dialog]";
/** Jumps to the first control of the next (or previous) part of the page. */
export function moveSection(step: 1 | -1, doc: Document = document) {
  const scope = navigationScope(doc);
  const items = focusables(scope);
  const sectionOf = (el: Element) =>
    el.parentElement?.closest(SECTIONS) ?? null;
  const current = doc.activeElement as HTMLElement | null;
  const at = current ? items.indexOf(current) : -1;
  const here = current ? sectionOf(current) : null;
  const ordered =
    step === 1
      ? items.slice(at + 1)
      : items.slice(0, Math.max(0, at)).reverse();
  const target = ordered.find((el) => sectionOf(el) !== here);
  if (!target) return false;
  // Going back lands on the first control of that section, not its last.
  const landing =
    step === 1
      ? target
      : (items.find((el) => sectionOf(el) === sectionOf(target)) ?? target);
  landing.focus({ preventScroll: true });
  landing.scrollIntoView({ block: "nearest", inline: "nearest" });
  return true;
}

/** Sliders and radio groups use the arrows themselves. */
export const ownsArrows = (el: Element | null) =>
  !!el?.matches('input[type="range"],input[type="radio"],[role="slider"]');

/** The page CSS zoom; pointer and box coordinates come out multiplied by it. */
export const uiZoom = () => Number(document.documentElement.style.zoom) || 1;

export const isTyping = (el: Element | null) =>
  !!el &&
  el.matches(
    'input:not([type="range"]):not([type="checkbox"]):not([type="radio"]),textarea,select,[contenteditable="true"]',
  );
