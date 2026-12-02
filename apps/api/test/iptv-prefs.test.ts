import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultPrefs,
  prefsFor,
  isCategoryHidden,
  adultItemsVisible,
  orderCategories,
  tvListPrefs,
} from "../src/modules/iptv/models/prefs.js";
import type { TVCategory } from "../../../packages/contracts/iptv.js";

const cat = (id: string, name: string, adult = false): TVCategory => ({
  id,
  section: "live",
  name,
  adult,
  count: 1,
});
const cats = [
  cat("1", "Portugal"),
  cat("2", "For Adults", true),
  cat("3", "Brasil"),
  cat("4", "Espanha"),
];

test("adult folders start hidden and can be shown", () => {
  const p = defaultPrefs();
  assert.equal(isCategoryHidden(cats[1], p), true);
  assert.equal(adultItemsVisible(cats, p), false);
  p.shownAdult.live = ["2"];
  assert.equal(isCategoryHidden(cats[1], p), false);
  assert.equal(adultItemsVisible(cats, p), true);
  p.hidden.live = ["2"];
  assert.equal(adultItemsVisible(cats, p), false);
  assert.equal(
    adultItemsVisible(cats, {
      ...defaultPrefs(),
      shownAdult: { live: ["99"], movie: [], series: [] },
    }),
    false,
  );
});
test("pinned first, then saved order, then provider order", () => {
  const p = {
    ...defaultPrefs(),
    pinned: { ...defaultPrefs().pinned, live: ["4"] },
    order: { ...defaultPrefs().order, live: ["3", "1"] },
  };
  assert.deepEqual(
    orderCategories(cats, p).map((c) => [c.id, c.pinned, c.hidden]),
    [
      ["4", true, false],
      ["3", false, false],
      ["1", false, false],
      ["2", false, true],
    ],
  );
});
test("schema caps pins at 4 and rejects unknown keys", () => {
  const ok = defaultPrefs();
  ok.pinned.live = ["1", "2", "3", "4"];
  assert.ok(tvListPrefs.safeParse(ok).success);
  ok.pinned.live.push("5");
  assert.equal(tvListPrefs.safeParse(ok).success, false);
  assert.equal(
    tvListPrefs.safeParse({ ...defaultPrefs(), extra: 1 }).success,
    false,
  );
});
test("prefsFor fills in missing parts", () => {
  assert.deepEqual(
    prefsFor({ tv: { l1: { favorites: { live: ["9"] } } } }, "l1").favorites
      .live,
    ["9"],
  );
  assert.deepEqual(prefsFor({}, "l1"), defaultPrefs());
});
test("prefsFor survives garbage and ignores unknown ids", () => {
  assert.deepEqual(prefsFor({ tv: { l1: "x" } }, "l1"), defaultPrefs());
  const p = {
    ...defaultPrefs(),
    pinned: { ...defaultPrefs().pinned, live: ["99", "4"] },
  };
  assert.deepEqual(
    orderCategories(cats, p).map((c) => c.id),
    ["4", "1", "2", "3"],
  );
});

test("catalog preferences keep only valid sorts, rows, matches and languages", () => {
  const p = prefsFor(
    {
      tv: {
        l: {
          vodSort: "rating",
          discoverRows: ["genres", "bogus", "hero"],
          tmdbMatch: {
            "movie:1": 603,
            "series:2": 0,
            "live:3": 1,
            "movie:4": -1,
          },
          versionLanguage: "EN",
        },
      },
    },
    "l",
  );
  assert.equal(p.vodSort, "rating");
  assert.deepEqual(p.discoverRows, ["hero", "genres"]);
  assert.deepEqual(p.tmdbMatch, { "movie:1": 603, "series:2": 0 });
  assert.equal(p.versionLanguage, "EN");
  const bad = prefsFor(
    { tv: { l: { vodSort: "popular", versionLanguage: "english" } } },
    "l",
  );
  assert.equal(bad.vodSort, undefined);
  assert.equal(bad.versionLanguage, undefined);
  assert.equal(
    tvListPrefs.safeParse({ ...defaultPrefs(), discoverRows: ["x"] }).success,
    false,
  );
  assert.equal(
    tvListPrefs.safeParse({ ...defaultPrefs(), vodSort: "year" }).success,
    true,
  );
});

test("the last multi-screen session is kept only when valid", () => {
  const ok = prefsFor(
    { tv: { l: { multi: { layout: "1+5", screens: ["1", null], focus: 1 } } } },
    "l",
  );
  assert.deepEqual(ok.multi, { layout: "1+5", screens: ["1", null], focus: 1 });
  for (const multi of [
    { layout: "4x4", screens: [], focus: 0 },
    { layout: "2", screens: [1], focus: 0 },
    { layout: "2", screens: [], focus: 6 },
  ])
    assert.equal(prefsFor({ tv: { l: { multi } } }, "l").multi, undefined);
  assert.equal(
    tvListPrefs.safeParse({
      ...defaultPrefs(),
      multi: { layout: "2x2", screens: Array(7).fill(null), focus: 0 },
    }).success,
    false,
  );
});
