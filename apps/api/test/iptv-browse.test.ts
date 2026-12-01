import test from "node:test";
import assert from "node:assert/strict";
import { normalizeXtreamCatalog } from "../src/modules/iptv/services/xtream.js";
import {
  defaultPrefs,
  prefsFor,
  tvListPrefs,
} from "../src/modules/iptv/models/prefs.js";
import {
  categoryPage,
  hiddenItemsView,
  searchIndex,
  sectionsView,
  visibleItem,
} from "../src/modules/iptv/models/views.js";
import { mergeGuides } from "../src/modules/iptv/services/epg.js";
import {
  maskedSource,
  mergeLists,
  publicState,
} from "../src/modules/member/models.js";
import { xtreamFixture } from "./fixtures/xtream.js";

const c = normalizeXtreamCatalog(xtreamFixture.catalog, 0);
const names = (page: ReturnType<typeof categoryPage>) =>
  page!.items.map((i) => (i as { name: string }).name);

test("hidden channels leave pages, search, details and counts", () => {
  const p = defaultPrefs();
  p.hiddenItems.live = ["102"];
  assert.deepEqual(names(categoryPage(c, p, "live", "1", 0, 60)), ["RTP1 HD"]);
  assert.ok(!searchIndex(c, p).some((e) => e.id === "102"));
  assert.equal(visibleItem(c, p, "live", "102"), undefined);
  assert.equal(sectionsView(c, p).sections.live!.total, 1);
  assert.deepEqual(
    hiddenItemsView(c, p, "live").map((i) => [i.id, i.name, i.category]),
    [["102", "SIC", "Portugal"]],
  );
});

test("live pages sort by name, number, recent and most watched", () => {
  const p = defaultPrefs();
  p.watched = {
    "101": { at: 10, count: 1 },
    "102": { at: 20, count: 5 },
  };
  const page = (sort: string) =>
    names(categoryPage(c, p, "live", "1", 0, 60, { sort: sort as never }));
  assert.deepEqual(page("name"), ["RTP1 HD", "SIC"]);
  assert.deepEqual(page("number"), ["RTP1 HD", "SIC"]);
  assert.deepEqual(page("recent"), ["SIC", "RTP1 HD"]);
  assert.deepEqual(page("popular"), ["SIC", "RTP1 HD"]);
});

test("favourites and recent channels are virtual live folders", () => {
  const p = defaultPrefs();
  p.favorites.live = ["102"];
  p.watched = {
    "101": { at: 30, count: 1 },
    "102": { at: 40, count: 1 },
    "103": { at: 50, count: 1 },
  };
  assert.deepEqual(names(categoryPage(c, p, "live", "__fav", 0, 60)), ["SIC"]);
  // Most recent first; adult channels stay out until an adult folder is shown.
  assert.deepEqual(names(categoryPage(c, p, "live", "__recent", 0, 60)), [
    "SIC",
    "RTP1 HD",
  ]);
});

test("new preferences survive validation and malformed values are dropped", () => {
  const raw = {
    ...defaultPrefs(),
    hiddenItems: { live: ["102"], movie: [], series: [] },
    watched: { "101": { at: 5, count: 2 }, bad: { at: "x", count: 1 } },
    liveSort: "number",
  };
  const parsed = prefsFor({ tv: { l: raw } }, "l");
  assert.deepEqual(parsed.hiddenItems.live, ["102"]);
  assert.deepEqual(parsed.watched, { "101": { at: 5, count: 2 } });
  assert.equal(parsed.liveSort, "number");
  assert.equal(
    prefsFor({ tv: { l: { ...raw, liveSort: "oops" } } }, "l").liveSort,
    undefined,
  );
  assert.ok(tvListPrefs.safeParse({ ...parsed }).success);
});

test("extra guides fill only channels the main guide lacks", () => {
  const programme = (title: string) => ({ title, start: 1, stop: 2 });
  const main = new Map([["rtp1.pt", [programme("Telejornal")]]]);
  const extra = new Map([
    ["rtp1.pt", [programme("Outro")]],
    ["sic.pt", [programme("Jornal da Noite")]],
  ]);
  const filled = mergeGuides(main, [extra], true);
  assert.equal(filled.get("rtp1.pt")![0].title, "Telejornal");
  assert.equal(filled.get("sic.pt")![0].title, "Jornal da Noite");
  assert.equal(mergeGuides(main, [extra], false).has("sic.pt"), false);
  assert.equal(
    mergeGuides(new Map(), [extra], false).get("sic.pt")![0].title,
    "Jornal da Noite",
    "without gap filling, extras still replace a guide that failed",
  );
});

test("extra guide sources stay private and are kept by reference", () => {
  const secret = "https://epg.test/guia.xml.gz?user=ana&pass=segredo";
  const stored = [
    {
      id: "l",
      name: "Casa",
      type: "m3u",
      url: "https://p.test/lista.m3u",
      epgSources: [secret],
    },
  ];
  const view = publicState({ iptv: stored }).iptv[0];
  assert.deepEqual(view.epgSources, ["epg.test/guia.xml.gz"]);
  assert.equal(maskedSource(secret), "epg.test/guia.xml.gz");
  assert.equal(
    maskedSource("https://p.test/ana/segredo/xmltv.xml"),
    "p.test/…/xmltv.xml",
    "credentials in the path stay hidden",
  );
  // Two sources with the same masked form keep their own URLs.
  const twins = [
    { ...stored[0], epgSources: [secret, secret.replace("ana", "rui")] },
  ];
  const twinsView = publicState({ iptv: twins }).iptv[0];
  assert.deepEqual(
    mergeLists(twins, [{ ...twinsView }])[0].epgSources,
    twins[0].epgSources,
  );
  const merged = mergeLists(stored, [
    {
      id: "l",
      name: "Casa",
      type: "m3u",
      epgSources: ["#0", "https://outra.test/epg.xml"],
      epgFillGaps: true,
    },
  ]);
  assert.deepEqual(merged[0].epgSources, [
    secret,
    "https://outra.test/epg.xml",
  ]);
  assert.equal(merged[0].epgFillGaps, true);
  // Lists sent back in their public form keep their sources.
  assert.deepEqual(
    mergeLists(stored, [{ ...view, epgSources: view.epgSources }])[0]
      .epgSources,
    [secret],
  );
  assert.throws(() =>
    mergeLists(stored, [
      { id: "l", name: "Casa", type: "m3u", epgSources: ["#7"] },
    ]),
  );
});
