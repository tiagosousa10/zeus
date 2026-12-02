import test from "node:test";
import assert from "node:assert/strict";
import {
  catchupWindow,
  m3uCatchup,
  m3uCatchupUrl,
  xtreamArchiveDays,
  xtreamTimeshiftUrl,
} from "../src/modules/iptv/models/catchup.js";

const start = Date.parse("2026-12-01T20:00:00Z");

test("Xtream archive days come from tv_archive and its duration", () => {
  assert.equal(
    xtreamArchiveDays({ tv_archive: 1, tv_archive_duration: "7" }),
    7,
  );
  assert.equal(xtreamArchiveDays({ tv_archive: "1" }), 1);
  assert.equal(
    xtreamArchiveDays({ tv_archive: 0, tv_archive_duration: 7 }),
    undefined,
  );
  assert.equal(xtreamArchiveDays({}), undefined);
});

test("Xtream timeshift uses the provider's local time and whole minutes", () => {
  assert.equal(
    xtreamTimeshiftUrl(
      "https://p.test",
      "u",
      "p",
      "101",
      start,
      3600,
      "Europe/Lisbon",
    ),
    "https://p.test/timeshift/u/p/60/2026-12-01:20-00/101.ts",
  );
  assert.equal(
    xtreamTimeshiftUrl(
      "https://p.test",
      "u",
      "p",
      "101",
      start,
      90,
      "Europe/Berlin",
    ),
    "https://p.test/timeshift/u/p/2/2026-12-01:21-00/101.ts",
  );
  // Unknown zones fall back to UTC rather than failing.
  assert.match(
    xtreamTimeshiftUrl("https://p.test", "u", "p", "1", start, 60, "Mars/Base"),
    /2026-12-01:20-00/,
  );
});

test("M3U catch-up attributes inherit the playlist header", () => {
  assert.deepEqual(
    m3uCatchup(
      {
        catchup: "append",
        "catchup-days": "3",
        "catchup-source": "?utc={utc}",
      },
      {},
    ),
    {
      mode: "append",
      days: 3,
      source: "?utc={utc}",
    },
  );
  assert.deepEqual(m3uCatchup({}, { catchup: "shift", "catchup-days": "5" }), {
    mode: "shift",
    days: 5,
  });
  assert.equal(m3uCatchup({}, {}), undefined);
  assert.equal(m3uCatchup({ catchup: "vod" }, {}), undefined);
});

test("M3U catch-up URLs cover default, append, shift, flussonic and xc", () => {
  const live = "https://p.test/live/u/p/101.ts";
  const utc = start / 1000;
  assert.equal(
    m3uCatchupUrl(
      live,
      {
        mode: "default",
        days: 1,
        source: "https://p.test/cu/{utc}/{duration}/{Y}{m}{d}{H}{M}",
      },
      start,
      3600,
    ),
    `https://p.test/cu/${utc}/3600/202612012000`,
  );
  assert.equal(
    m3uCatchupUrl(
      live,
      { mode: "append", days: 1, source: "?start=${start}&end=${end}" },
      start,
      60,
    ),
    `${live}?start=${utc}&end=${utc + 60}`,
  );
  assert.equal(
    m3uCatchupUrl(live, { mode: "shift", days: 1 }, start, 60),
    `${live}?utc=${utc}&lutc=${utc + 60}`,
  );
  assert.equal(
    m3uCatchupUrl(
      "https://p.test/ch/index.m3u8?token=x",
      { mode: "flussonic", days: 1 },
      start,
      60,
    ),
    `https://p.test/ch/index-${utc}-60.m3u8?token=x`,
  );
  assert.equal(
    m3uCatchupUrl(live, { mode: "xc", days: 1 }, start, 3600),
    "https://p.test/timeshift/u/p/60/2026-12-01:20-00/101.ts",
  );
});

test("catch-up requests must fall inside the channel's archive", () => {
  const now = start + 3 * 3600_000;
  assert.deepEqual(catchupWindow({ start, duration: 3600 }, 7, now), {
    start,
    duration: 3600,
  });
  // A programme still on air ends at "now".
  assert.deepEqual(
    catchupWindow({ start: now - 600_000, duration: 3600 }, 7, now),
    {
      start: now - 600_000,
      duration: 600,
    },
  );
  assert.equal(
    catchupWindow({ start: now - 8 * 86_400_000, duration: 60 }, 7, now),
    undefined,
  );
  assert.equal(
    catchupWindow({ start: now + 60_000, duration: 60 }, 7, now),
    undefined,
  );
  assert.equal(
    catchupWindow({ start, duration: 60 }, undefined, now),
    undefined,
  );
});

test("live catch-up resolves to the archive only for archived channels", async () => {
  const { upstreamFor } =
    await import("../src/modules/iptv/services/account.js");
  const { normalizeXtreamCatalog } =
    await import("../src/modules/iptv/services/xtream.js");
  const { xtreamFixture } = await import("./fixtures/xtream.js");
  const catalog = normalizeXtreamCatalog(xtreamFixture.catalog, 0);
  catalog.live.items[0] = { ...catalog.live.items[0], archiveDays: 3 };
  const list = {
    id: "l",
    name: "Casa",
    type: "xtream" as const,
    url: "https://p.test",
    username: "u",
    password: "p",
  };
  const account = { formats: [], timezone: "Europe/Lisbon" };
  const recent = Date.now() - 2 * 3600_000;
  const archived = upstreamFor(list, catalog, undefined, account, {
    section: "live",
    id: catalog.live.items[0].id,
    catchup: { start: recent, duration: 3600 },
  });
  assert.equal(archived?.kind, "ts");
  assert.match(archived!.url, /^https:\/\/p\.test\/timeshift\/u\/p\/60\//);
  assert.equal(
    upstreamFor(list, catalog, undefined, account, {
      section: "live",
      id: catalog.live.items[1].id,
      catchup: { start: recent, duration: 3600 },
    }),
    undefined,
    "no archive, no catch-up",
  );
  assert.equal(
    upstreamFor(list, catalog, undefined, account, {
      section: "live",
      id: catalog.live.items[0].id,
      catchup: { start: Date.now() - 5 * 86_400_000, duration: 3600 },
    }),
    undefined,
    "older than the archive",
  );
});
