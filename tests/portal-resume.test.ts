import { test } from "node:test";
import assert from "node:assert/strict";
import {
  lastChannel,
  titlesInProgress,
} from "../apps/web/src/features/portal/models/resume";

const entry = (
  id: string,
  position: number,
  updatedAt: string,
  extra = {},
) => ({
  id,
  type: "movie",
  name: id,
  position,
  duration: 100,
  updatedAt,
  ...extra,
});

test("titles in progress skip unstarted, finished and malformed entries", () => {
  const titles = titlesInProgress(
    {
      a: entry("a", 40, "2026-12-01"),
      b: entry("b", 0, "2026-12-05"),
      c: entry("c", 97, "2026-12-06"),
      d: entry("d", 30, "2026-12-07", { completed: true }),
      e: entry("e", 20, "2026-12-09"),
      f: null,
      g: { id: "g" },
    },
    4,
  );
  assert.deepEqual(
    titles.map((t) => t.id),
    ["e", "a"],
  );
});

test("titles in progress keep only the most recent ones", () => {
  const progress = Object.fromEntries(
    [1, 2, 3, 4, 5, 6].map((n) => [n, entry(`t${n}`, 10, `2026-12-0${n}`)]),
  );
  assert.deepEqual(
    titlesInProgress(progress, 3).map((t) => t.id),
    ["t6", "t5", "t4"],
  );
});

test("last channel follows the chosen list, else the first", () => {
  const list = (id: string) => ({
    id,
    name: `Lista ${id}`,
    type: "m3u" as const,
    configured: { url: true, username: false, password: false, epgUrl: false },
    epgSources: [],
    epgFillGaps: false,
  });
  const state = {
    iptv: [list("a"), list("b")],
    tv: { a: { lastChannel: "1" }, b: {} },
  };
  assert.deepEqual(lastChannel(state), { listName: "Lista a" });
  assert.equal(lastChannel(state, "b"), null);
  assert.equal(lastChannel({ iptv: [] }), null);
});
