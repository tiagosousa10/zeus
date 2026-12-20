import assert from "node:assert/strict";
import test from "node:test";
import {
  addonStatus,
  chooseInitialEpisode,
  pickBestSource,
  sourceKey,
} from "../apps/web/src/features/cinema/models/sources";
import { streamFacts } from "../apps/web/src/features/cinema/models/media";

const s = (name: string, title = "", extra = {}) => ({ name, title, ...extra });

test("cached Sources win over quality and seeders", () => {
  const best = pickBestSource([
    s("Torrentio 1080p", "👤 900"),
    s("[RD+] Comet 720p"),
    s("Torrentio 2160p", "👤 2000"),
  ]);
  assert.equal(best?.name, "[RD+] Comet 720p");
});

test("the preferred quality wins, defaulting to 1080p, and a lower quality beats a higher one at the same distance", () => {
  const streams = [
    s("A 2160p", "👤 5000"),
    s("B 1080p", "👤 10"),
    s("C 720p", "👤 900"),
  ];
  assert.equal(pickBestSource(streams)?.name, "B 1080p");
  assert.equal(pickBestSource(streams, { quality: "720p" })?.name, "C 720p");
  assert.equal(
    pickBestSource([s("A 2160p"), s("C 720p")], { quality: "1080p" })?.name,
    "C 720p",
  );
});

test("seeders break ties, then the last Source used for the title", () => {
  const streams = [
    s("A 1080p", "👤 10", { infoHash: "a".repeat(40) }),
    s("B 1080p", "👤 300", { infoHash: "b".repeat(40) }),
    s("C 1080p", "👤 300", { infoHash: "c".repeat(40) }),
  ];
  assert.equal(pickBestSource(streams)?.name, "B 1080p");
  assert.equal(
    pickBestSource(streams, { lastKey: sourceKey(streams[2]) })?.name,
    "C 1080p",
  );
});

test("external Sources are never chosen automatically", () => {
  assert.equal(
    pickBestSource([s("Site 1080p", "", { externalUrl: "https://x.pt" })]),
    undefined,
  );
  assert.equal(pickBestSource([]), undefined);
});

const videos = [1, 2, 3].map((episode) => ({
  id: `tt1:1:${episode}`,
  season: 1,
  episode,
}));
const entry = (position: number, updatedAt: string, completed = false) => ({
  id: "tt1",
  type: "series" as const,
  name: "Série",
  position,
  duration: 100,
  updatedAt,
  completed,
});

test("the initial episode is the requested one, else the last watched", () => {
  const progress = {
    "tt1:1:1": entry(50, "2026-01-01"),
    "tt1:1:3": entry(20, "2026-02-01"),
  };
  assert.equal(chooseInitialEpisode(videos, progress).id, "tt1:1:3");
  assert.equal(
    chooseInitialEpisode(videos, progress, { season: 1, episode: 2 }).id,
    "tt1:1:2",
  );
  assert.equal(chooseInitialEpisode(videos, {}).id, "tt1:1:1");
});

test("after 95 % or a completed episode, the next one is chosen", () => {
  assert.equal(
    chooseInitialEpisode(videos, { "tt1:1:1": entry(96, "2026-01-01") }).id,
    "tt1:1:2",
  );
  assert.equal(
    chooseInitialEpisode(videos, { "tt1:1:2": entry(0, "2026-01-01", true) })
      .id,
    "tt1:1:3",
  );
  assert.equal(
    chooseInitialEpisode(videos, { "tt1:1:3": entry(99, "2026-01-01") }).id,
    "tt1:1:3",
  );
});

test("add-on status counts the Add-ons that answered and those that failed", () => {
  const status = addonStatus({
    streams: [
      { addonName: "Torrentio" },
      { addonName: "Torrentio" },
      { addonName: "Comet" },
    ],
    errors: [
      "Knightcrawler: não foi possível obter Fontes.",
      { addon: "MediaFusion", error: "Tempo esgotado" },
    ],
  });
  assert.equal(status.responded, 2);
  assert.equal(status.total, 4);
  assert.deepEqual(
    status.pips.map((p) => [p.name, p.state]),
    [
      ["Torrentio", "ok"],
      ["Comet", "ok"],
      ["Knightcrawler", "fail"],
      ["MediaFusion", "fail"],
    ],
  );
});

test("4k is shown as 4K", () => {
  assert.equal(streamFacts({ name: "Torrentio 4k" }).quality, "4K");
  assert.equal(streamFacts({ name: "Torrentio 4k" }).rank, 4);
});
