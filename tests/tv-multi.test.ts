import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LAYOUTS,
  assign,
  changeLayout,
  close,
  emptySession,
  moveFocus,
  promote,
  swap,
  visibleScreens,
} from "../apps/web/src/features/tv/models/multi";

test("layouts have one grid area per screen", () => {
  for (const [name, l] of Object.entries(LAYOUTS)) {
    const areas = new Set(l.areas.replace(/'/g, "").split(/\s+/));
    assert.equal(areas.size, l.count, name);
  }
});

test("changing layout keeps every channel and a visible focus", () => {
  let s = emptySession("3x2");
  for (const [i, id] of ["a", "b", "c", "d", "e", "f"].entries())
    s = assign(s, i, id);
  s = { ...s, focus: 5 };
  const two = changeLayout(s, "2");
  assert.deepEqual(two.screens, ["a", "b", "c", "d", "e", "f"]);
  assert.equal(two.focus, 0);
  assert.equal(changeLayout(two, "1+5").screens[5], "f");
});

test("promote and swap move the sound with the channel", () => {
  const s = { ...assign(assign(emptySession(), 0, "a"), 3, "d"), focus: 3 };
  const p = promote(s, 3);
  assert.deepEqual([p.screens[0], p.screens[3], p.focus], ["d", "a", 0]);
  const other = swap({ ...s, focus: 1 }, 0, 3);
  assert.equal(other.focus, 1);
});

test("closing frees the screen, focus wraps and the list limit caps screens", () => {
  const s = assign(emptySession("2x2"), 2, "c");
  assert.equal(close(s, 2).screens[2], null);
  assert.equal(moveFocus({ ...s, focus: 0 }, -1, 4).focus, 3);
  assert.equal(moveFocus({ ...s, focus: 3 }, 1, 4).focus, 0);
  assert.equal(visibleScreens(s, 2), 2);
  assert.equal(visibleScreens(s, 6), 4);
});
