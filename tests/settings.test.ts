import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_APP_SETTINGS,
  appSettings,
  clock,
  setTimeFormat,
  startupPath,
} from "../apps/web/src/shared/models/settings";
import { nextInDirection } from "../apps/web/src/shared/navigation/spatial";

test("settings fall back to defaults and stay in range", () => {
  assert.deepEqual(appSettings({}), DEFAULT_APP_SETTINGS);
  const s = appSettings({
    uiScale: 9,
    motion: "wild",
    remoteNav: false,
    timeFormat: "12",
    startupPage: "tv-guide",
    tvStart: "last",
    bufferSeconds: 45,
    streamFormat: "compat",
    epgRefreshHours: 6,
    sourceFailover: false,
  });
  assert.equal(s.uiScale, 1.3);
  assert.equal(s.motion, "system");
  assert.equal(s.remoteNav, false);
  assert.equal(s.timeFormat, "12");
  assert.equal(s.startupPage, "tv-guide");
  assert.equal(s.tvStart, "last");
  assert.equal(s.bufferSeconds, 30);
  assert.equal(s.streamFormat, "compat");
  assert.equal(s.epgRefreshHours, 6);
  assert.equal(s.sourceFailover, false);
  assert.equal(appSettings({ uiScale: 0.2 }).uiScale, 0.85);
  assert.equal(startupPath("tv-last"), "/tv#section=live&last=1");
  assert.equal(startupPath("portal"), "/portal");
});

test("clocks follow the chosen time format", () => {
  const at = new Date(2026, 11, 2, 21, 5).getTime();
  setTimeFormat("24");
  assert.equal(clock(at), "21:05");
  setTimeFormat("12");
  assert.match(clock(at), /^9:05\s?PM$/);
  setTimeFormat("24");
});

test("arrows pick the nearest control in that direction", () => {
  const box = (left: number, top: number) => ({
    left,
    top,
    width: 100,
    height: 60,
  });
  const grid = [
    { item: "a", box: box(0, 0) },
    { item: "b", box: box(120, 0) },
    { item: "c", box: box(240, 0) },
    { item: "d", box: box(0, 80) },
    { item: "e", box: box(120, 80) },
    { item: "f", box: box(400, 200) },
  ];
  const from = box(120, 0);
  const others = grid.filter((g) => g.item !== "b");
  assert.equal(nextInDirection(from, others, "right"), "c");
  assert.equal(nextInDirection(from, others, "left"), "a");
  assert.equal(nextInDirection(from, others, "down"), "e");
  assert.equal(nextInDirection(from, others, "up"), undefined);
  // Staying in the row beats a closer but diagonal control.
  assert.equal(
    nextInDirection(
      box(0, 80),
      grid.filter((g) => g.item !== "d"),
      "right",
    ),
    "e",
  );
});
