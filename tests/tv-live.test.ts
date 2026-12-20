import test from "node:test";
import assert from "node:assert/strict";
import {
  airedRatio,
  openingFolder,
  pagesForRows,
  rowForNumber,
  visibleRows,
} from "../apps/web/src/features/tv/models/live-list";
import { guideBlock } from "../apps/web/src/features/tv/models/guide-helpers";

test("visible rows cover the viewport plus overscan, within the list", () => {
  assert.deepEqual(visibleRows(0, 300, 70, 100, 2), { start: 0, end: 7 });
  assert.deepEqual(visibleRows(700, 300, 70, 100, 2), { start: 8, end: 17 });
  assert.deepEqual(visibleRows(6800, 300, 70, 100, 2), { start: 95, end: 100 });
  assert.deepEqual(visibleRows(0, 300, 70, 0), { start: 0, end: 0 });
});

test("rows map to the server pages that hold them", () => {
  assert.deepEqual(pagesForRows(0, 10), [0]);
  assert.deepEqual(pagesForRows(40, 60), [0, 1]);
  assert.deepEqual(pagesForRows(96, 97), [2]);
  assert.deepEqual(pagesForRows(5, 5), []);
});

test("typed numbers find the provider's number, or the row without one", () => {
  const numbered = new Map([
    [0, { number: 101 }],
    [1, { number: 7 }],
  ]);
  assert.equal(rowForNumber(7, numbered, 50), 1);
  assert.equal(rowForNumber(3, numbered, 50), -1);
  const plain = new Map([[0, {}]]);
  assert.equal(rowForNumber(12, plain, 50), 11);
  assert.equal(rowForNumber(51, plain, 50), -1);
  assert.equal(rowForNumber(0, plain, 50), -1);
});

test("the Workspace opens on the last folder, else the first real one", () => {
  const folders = ["__fav", "pt", "br"].map((id) => ({
    id,
    name: id,
    count: 1,
    pinned: false,
    hidden: false,
  }));
  const virtual = (id: string) => id.startsWith("__");
  assert.equal(openingFolder(folders, "br", virtual)?.id, "br");
  assert.equal(openingFolder(folders, "__fav", virtual)?.id, "__fav");
  assert.equal(openingFolder(folders, "gone", virtual)?.id, "pt");
  assert.equal(openingFolder(folders, null, virtual)?.id, "pt");
  assert.equal(openingFolder([], null, virtual), undefined);
});

test("aired ratio stays between 0 and 1", () => {
  const p = { title: "x", start: 100, stop: 200 };
  assert.equal(airedRatio(p, 150), 0.5);
  assert.equal(airedRatio(p, 50), 0);
  assert.equal(airedRatio(p, 500), 1);
});

test("guide blocks never pass the edges of the day", () => {
  assert.deepEqual(guideBlock({ start: 50, stop: 150 }, 100, 200), {
    left: 0,
    width: 50,
  });
  assert.deepEqual(guideBlock({ start: 180, stop: 260 }, 100, 200), {
    left: 80,
    width: 20,
  });
  assert.deepEqual(guideBlock({ start: 250, stop: 300 }, 100, 200), {
    left: 100,
    width: 0,
  });
});
