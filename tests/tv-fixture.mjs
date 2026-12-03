// Isolated UI contracts: all API responses are synthetic; no database/provider credentials.
import { mockMember } from "./visual-fixtures.mjs";
export const tvState = {
  iptv: [
    {
      id: "fixture",
      name: "Casa",
      type: "xtream",
      url: "https://fixture.example.test",
      username: "fixture",
      password: "fixture-only",
    },
    {
      id: "other",
      name: "Viagem",
      type: "m3u",
      url: "https://other.example.test/list.m3u",
    },
  ],
  tv: {},
};
export async function tvFixture(
  page,
  { media, largeSearch = false, downloads: downloadsOn = false } = {},
) {
  const member = await mockMember(page, tvState),
    now = Date.now(),
    requests = [],
    starts = [],
    stops = [];
  const poster = "/art/img/zeus-6.webp";
  const category = {
    id: "pt",
    name: "Portugal",
    country: "PT",
    count: 49,
    pinned: true,
    hidden: false,
  };
  const item = (section, i) => ({
    id: String(i),
    name: `${section === "live" ? "Canal" : section === "movie" ? "Filme" : "Série"} ${i}`,
    categoryId: "pt",
    number: i + 1,
    tags: ["HD"],
    poster,
    year: 2024,
    rating: 8,
    added: now - i,
    container: "mp4",
    adult: false,
    // The first live channels keep a week of catch-up.
    ...(section === "live" && i < 5 ? { archiveDays: 7 } : {}),
  });
  const items = Object.fromEntries(
    ["live", "movie", "series"].map((s) => [
      s,
      Array.from({ length: 49 }, (_, i) => item(s, i)),
    ]),
  );
  let categoryGate, channelGuideGate;
  const hiddenFor = (section) =>
    member.getState().tv?.fixture?.hidden?.[section]?.includes("pt");
  let delay = 0,
    guideError = false,
    mode = "mp4",
    compatibilityAvailable = false,
    failedPlay = false,
    limitedPlay = false,
    pacedPlay = false,
    sources = [],
    multiScreens = 4;
  // Downloads, online subtitles and other sources live in memory too.
  const downloads = [];
  await page.route("**/api/downloads**", async (route) => {
    const u = new URL(route.request().url());
    const method = route.request().method();
    requests.push({ path: u.pathname, query: u.search, method });
    const [, , , id, action] = u.pathname.split("/");
    if (!downloadsOn)
      return route.fulfill({ json: { enabled: false, items: [] } });
    if (u.pathname === "/api/downloads" && method === "POST") {
      const body = route.request().postDataJSON();
      const item = {
        id: `d${downloads.length + 1}`,
        listId: body.listId,
        section: body.section,
        itemId: body.id,
        ...(body.episodeId ? { episodeId: body.episodeId } : {}),
        title: `${body.section === "movie" ? "Filme" : "Série"} ${body.id}`,
        container: "mp4",
        status: "downloading",
        bytes: 0,
        total: 1000,
        createdAt: Date.now(),
        hasPoster: false,
      };
      downloads.push(item);
      return route.fulfill({ status: 201, json: item });
    }
    const found = downloads.find((d) => d.id === id);
    if (action === "file")
      return media
        ? media(route)
        : route.fulfill({ status: 404, body: "No media fixture" });
    if (action === "pause" && found) found.status = "paused";
    if (action === "resume" && found) found.status = "downloading";
    if (method === "DELETE" && found)
      downloads.splice(downloads.indexOf(found), 1);
    if (found && action) return route.fulfill({ json: found });
    return route.fulfill({
      json: {
        enabled: true,
        folder: "/Users/zeus/Library/Application Support/Zeus/downloads",
        free: 40 * 1024 ** 3,
        used: 2 * 1024 ** 3,
        items: downloads,
      },
    });
  });
  await page.route("**/api/subtitles/online**", async (route) => {
    const u = new URL(route.request().url());
    requests.push({ path: u.pathname, query: u.search, method: "GET" });
    if (u.pathname.endsWith("/online"))
      return route.fulfill({
        json: [
          {
            fileId: 77,
            language: "pt-pt",
            release: "Filme.0.2024.1080p.WEB",
            fps: 23.976,
            downloads: 4812,
            hearingImpaired: false,
            trusted: true,
          },
          {
            fileId: 78,
            language: "pt-pt",
            release: "Filme.0.2024.HDTV",
            fps: 25,
            downloads: 310,
            hearingImpaired: false,
            trusted: false,
          },
        ],
      });
    return route.fulfill({
      status: 200,
      headers: {
        "content-type": "text/vtt; charset=utf-8",
        "x-subtitles-remaining": "4",
      },
      body: "WEBVTT\n\n00:00:00.000 --> 00:00:30.000\nA luz voltou a acender-se.\n",
    });
  });
  // Recordings live in memory for the page's lifetime.
  const recordings = [];
  await page.route("**/api/recordings**", async (route) => {
    const u = new URL(route.request().url());
    const method = route.request().method();
    requests.push({ path: u.pathname, query: u.search, method });
    const id = u.pathname.split("/")[3];
    if (u.pathname === "/api/recordings" && method === "POST") {
      const body = route.request().postDataJSON();
      const recording = {
        id: `r${recordings.length + 1}`,
        ...body,
        status: body.start <= Date.now() ? "recording" : "scheduled",
        size: 0,
      };
      recordings.push(recording);
      return route.fulfill({ status: 201, json: { recording } });
    }
    if (u.pathname.endsWith("/stop")) {
      const index = recordings.findIndex((r) => r.id === id);
      if (recordings[index]?.status === "scheduled")
        recordings.splice(index, 1);
      else if (recordings[index])
        recordings[index] = {
          ...recordings[index],
          status: "completed",
          size: 2_500_000_000,
        };
      return route.fulfill({ json: { stopped: true } });
    }
    if (method === "DELETE") {
      recordings.splice(
        recordings.findIndex((r) => r.id === id),
        1,
      );
      return route.fulfill({ json: { deleted: true } });
    }
    if (u.pathname.endsWith("/file"))
      return media
        ? media(route)
        : route.fulfill({ status: 404, body: "No media fixture" });
    return route.fulfill({ json: recordings });
  });
  await page.route("**/api/iptv/**", async (route) => {
    const u = new URL(route.request().url()),
      p = u.pathname;
    if (!p.startsWith("/api/iptv/")) return route.continue();
    requests.push({
      path: p,
      query: u.search,
      method: route.request().method(),
    });
    let json = {};
    if (p.includes("/play/") && !p.endsWith("/stop")) {
      if (!media)
        return route.fulfill({ status: 502, body: "No media fixture" });
      return media(route);
    }
    if (p.endsWith("/stop")) {
      stops.push(p);
      json = { stopped: true };
    } else if (p.endsWith("/play")) {
      const body = route.request().postDataJSON();
      starts.push(body);
      const token = `${mode}-${starts.length}`;
      if (body.id === "slow") await new Promise((r) => setTimeout(r, 1500));
      if (pacedPlay) {
        pacedPlay = false;
        return route.fulfill({
          status: 429,
          json: {
            error: "A abrir canais depressa demais. Espera um momento.",
            code: "rate_limited",
            retryAfter: 1,
          },
        });
      }
      if (limitedPlay && body.screen !== undefined) {
        limitedPlay = false;
        return route.fulfill({
          status: 429,
          json: {
            error:
              "A tua lista permite 2 ligações ao mesmo tempo. Fecha um ecrã para abrir outro.",
            limit: 2,
          },
        });
      }
      if (failedPlay) {
        failedPlay = false;
        return route.fulfill({
          status: 502,
          json: { error: "Fornecedor indisponível." },
        });
      }
      const playbackMode = body.compatibility ? "remux" : mode;
      json = {
        token,
        compatibilityAvailable,
        compatible: body.compatibility === true,
        type: playbackMode === "remux" ? "mp4" : playbackMode,
        url: `/api/iptv/play/${token}/${playbackMode === "hls" ? "index.m3u8" : playbackMode === "mpegts" ? "stream.ts" : playbackMode === "remux" ? "remux" : "file.mp4"}`,
        remux: playbackMode === "remux",
      };
    } else if (p.endsWith("/sources")) {
      json = sources;
    } else if (p.endsWith("/multi")) {
      json = { screens: multiScreens };
    } else if (/\/live\/hidden$/.test(p)) {
      json = (member.getState().tv?.fixture?.hiddenItems?.live ?? []).map(
        (id) => ({ id, name: `Canal ${id}`, category: "Portugal" }),
      );
    } else if (p.endsWith("/epg/coverage")) {
      json = { channels: 49, withGuide: 45 };
    } else if (p.endsWith("/search-index")) {
      json = [
        ...(hiddenFor("live")
          ? []
          : Array.from({ length: largeSearch ? 50000 : 120 }, (_, i) => ({
              k: "l",
              id: String(i),
              n: `Canal ${String(i).padStart(5, "0")}`,
              c: "Portugal",
            }))),
        ...["movie", "series"].flatMap((section) =>
          hiddenFor(section)
            ? []
            : items[section].map((x) => ({
                k: section === "movie" ? "m" : "s",
                id: x.id,
                n: x.name,
                c: "Portugal",
              })),
        ),
      ];
    } else if (p.endsWith("/epg/now"))
      json = Object.fromEntries(
        (hiddenFor("live") ? [] : items.live).map((x) => [
          x.id,
          {
            now: {
              title: "Telejornal",
              start: now - 1200000,
              stop: now + 1800000,
            },
            next: {
              title: "O mundo",
              start: now + 1800000,
              stop: now + 5400000,
            },
          },
        ]),
      );
    else if (p.includes("/epg/channel/")) {
      if (channelGuideGate) {
        const gate = channelGuideGate;
        channelGuideGate = undefined;
        gate.startedResolve();
        await gate.response;
      }
      if (guideError)
        return route.fulfill({
          status: 502,
          json: { error: "Guia indisponível." },
        });
      json = p.endsWith("/empty")
        ? []
        : [
            {
              title: "Jornal da Tarde",
              start: now - 5400000,
              stop: now - 1200000,
              description: "Edição da tarde",
            },
            {
              title: "Guia exclusivo do canal",
              start: now - 1200000,
              stop: now + 1800000,
              description: "Programa curto do fornecedor",
            },
            {
              title: "Seguinte exclusivo",
              start: now + 1800000,
              stop: now + 5400000,
            },
          ];
    } else if (p.endsWith("/epg/grid")) {
      if (guideError)
        return route.fulfill({
          status: 502,
          json: { error: "Guia indisponível." },
        });
      const from = +u.searchParams.get("from"),
        to = +u.searchParams.get("to");
      json = {
        availableDays: [new Date().toLocaleDateString("en-CA")],
        availability: { from, to, timezone: u.searchParams.get("timezone") },
        channels: (hiddenFor("live") ? [] : items.live)
          .slice(0, 40)
          .map((x) => ({
            ...x,
            programmes: [
              {
                title: "Telejornal",
                start: now - (x.id === "1" ? 2400000 : 1200000),
                stop: now + (x.id === "1" ? 3600000 : 1800000),
              },
              {
                title: "Amanhã",
                start: now + (x.id === "1" ? 3600000 : 1800000),
                stop: now + 5400000,
              },
            ],
          })),
        total: 49,
        page: 0,
        size: 40,
      };
    } else if (p.includes("/categories/")) {
      const s = p.split("/")[5],
        all =
          p.includes("/fixture/") && hiddenFor(s) ? [] : items[s] || items.live;
      const prefs = member.getState().tv?.fixture ?? {};
      const hiddenItems = new Set(prefs.hiddenItems?.[s] ?? []);
      const q = (u.searchParams.get("q") ?? "").toLowerCase();
      let filtered = all.filter(
        (x) =>
          !hiddenItems.has(x.id) &&
          (!q || x.name.toLowerCase().includes(q)) &&
          (u.searchParams.get("favorites") !== "1" ||
            prefs.favorites?.[s]?.includes(x.id)),
      );
      if (u.searchParams.get("sort") === "name")
        filtered = [...filtered].sort((a, b) => a.name.localeCompare(b.name));
      const n = u.searchParams.has("anchor")
        ? Math.floor(+u.searchParams.get("anchor") / 48)
        : +(u.searchParams.get("page") || 0);
      json = {
        items: filtered
          .slice(n * 48, n * 48 + 48)
          .map((x) =>
            p.includes("/other/") ? { ...x, name: "Viagem " + x.name } : x,
          ),
        total: filtered.length,
        page: n,
        size: 48,
      };
      if (categoryGate && p.includes("/fixture/")) {
        const gate = categoryGate;
        categoryGate = undefined;
        gate.startedResolve();
        await gate.response;
      }
      if (delay && p.includes("/fixture/"))
        await new Promise((r) => setTimeout(r, delay));
    } else if (/\/(movie|series)\/discover$/.test(p)) {
      const s = p.split("/")[5];
      const visible = items[s].map((x) =>
        Number(x.id) % 4 === 0 ? { ...x, language: "PT" } : x,
      );
      json = {
        tmdb: true,
        hero: visible.slice(0, 3).map((x, i) => ({
          item: x,
          backdrop: poster,
          overview: `Destaque ${i + 1} desta semana.`,
          genres: ["Drama"],
          rating: 7.8,
        })),
        trending: visible.slice(2, 9),
        recent: visible.slice(0, 20),
        genres: [{ name: "Drama", items: visible.slice(1, 8) }],
      };
    } else if (p.endsWith("/history")) {
      const progress = member.getState().tv?.fixture?.progress ?? {};
      json = Object.entries(progress)
        .filter(([key]) => /^(movie|series):/.test(key))
        .map(([key, value]) => {
          const [section, id, episodeId] = key.split(":");
          return {
            section,
            id,
            name: item(section, id).name,
            poster,
            ...(episodeId ? { episodeId } : {}),
            ...value,
          };
        })
        .sort((a, b) => b.updatedAt - a.updatedAt);
    } else if (p.endsWith("/versions")) {
      const [s, id] = p.split("/").slice(5, 7);
      json = [
        {
          id,
          name: item(s, id).name,
          category: "Portugal",
          language: "PT",
          year: 2024,
          poster,
        },
        {
          id: "7",
          name: `EN | ${item(s, "7").name}`,
          category: "Inglês",
          language: "EN",
          year: 2024,
        },
      ];
    } else if (p.endsWith("/extra")) {
      const [s, id] = p.split("/").slice(5, 7);
      const chosen = member.getState().tv?.fixture?.tmdbMatch?.[`${s}:${id}`];
      json =
        chosen === 0
          ? { extra: null, match: "off" }
          : {
              match: chosen ? "manual" : "auto",
              extra: {
                tmdbId: chosen || 603,
                title: chosen ? "Clube de Combate" : "Filme TMDB",
                overview: "Sinopse vinda do TMDB.",
                rating: 7.8,
                votes: 2340,
                certification: "M/14",
                runtime: 118,
                genres: ["Drama", "Mistério"],
                cast: [{ name: "Ana Moreira", role: "Marta", photo: poster }],
                crew: [{ name: "Marta Reis", role: "Realização" }],
                trailer: "abcdefgh",
                related: items[s].slice(3, 8),
                episodes:
                  s === "series"
                    ? [
                        {
                          season: 1,
                          number: 1,
                          title: "A partida",
                          still: poster,
                        },
                      ]
                    : [],
                ...(s === "series"
                  ? {
                      nextEpisode: {
                        season: 2,
                        number: 4,
                        airDate: "2026-12-11",
                      },
                    }
                  : {}),
              },
            };
    } else if (p.endsWith("/tmdb-search")) {
      json = [
        {
          id: 550,
          title: "Clube de Combate",
          year: 1999,
          overview: "Um empregado de escritório insone.",
        },
      ];
    } else if (/\/series\/[^/]+$/.test(p))
      json = {
        ...item("series", p.split("/").at(-1)),
        plot: "Os portais guardam histórias de coragem e descoberta.",
        genre: "Drama",
        cast: ["Ana Silva"],
        seasons: [
          {
            number: 1,
            name: "Temporada 1",
            episodes: Array.from({ length: 12 }, (_, i) => ({
              id: `e${i}`,
              season: 1,
              number: i + 1,
              title: `O caminho ${i + 1}`,
              thumb: poster,
              durationMin: 2,
              container: "mp4",
            })),
          },
        ],
      };
    else if (/\/movie\/[^/]+$/.test(p))
      json = {
        ...item("movie", p.split("/").at(-1)),
        backdrop: poster,
        plot: "Uma viagem através de um mundo desconhecido.",
        genre: "Aventura",
        durationMin: 2,
        age: "12+",
        cast: ["Ana Silva", "Rui Costa"],
      };
    else if (/^\/api\/iptv\/lists\/[^/]+$/.test(p)) {
      const hidden = member.getState().tv?.[p.split("/").at(-1)]?.hidden || {};
      json = {
        fetchedAt: now,
        sections: Object.fromEntries(
          ["live", "movie", "series"].map((s) => [
            s,
            {
              categories: [
                { ...category, hidden: hidden[s]?.includes("pt") || false },
              ],
              total: 49,
              hiddenCount: hidden[s]?.length || 0,
            },
          ]),
        ),
      };
    }
    return route.fulfill({ json }).catch(() => {});
  });
  return {
    ...member,
    recordings,
    requests,
    starts,
    stops,
    setDelay: (v) => (delay = v),
    holdNextChannelGuide: () => {
      let startedResolve, release;
      const started = new Promise((r) => (startedResolve = r)),
        response = new Promise((r) => (release = r));
      channelGuideGate = { startedResolve, response };
      return { started, release };
    },
    holdNextCategory: () => {
      let startedResolve, release;
      const started = new Promise((r) => (startedResolve = r)),
        response = new Promise((r) => (release = r));
      categoryGate = { startedResolve, response };
      return { started, release };
    },
    setMode: (v) => (mode = v),
    setCompatibilityAvailable: (v) => (compatibilityAvailable = v),
    failNextPlay: () => (failedPlay = true),
    paceNextPlay: () => (pacedPlay = true),
    limitNextScreen: () => (limitedPlay = true),
    setMultiScreens: (v) => (multiScreens = v),
    setSources: (v) => (sources = v),
    downloads,
    setGuideError: (v) => (guideError = v),
  };
}
export async function settleTV(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime < 5000)
        .map((a) => a.finished.catch(() => {})),
    );
    await Promise.all(
      [...document.images]
        .filter(
          (i) =>
            i.getBoundingClientRect().top < innerHeight &&
            i.getBoundingClientRect().bottom > 0,
        )
        .map((i) => {
          i.loading = "eager";
          return i.decode().catch(() => {});
        }),
    );
    await new Promise((r) =>
      requestAnimationFrame(() => requestAnimationFrame(r)),
    );
  });
}
export async function startTVServer(port) {
  const { spawn } = await import("node:child_process");
  const child = spawn(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "--config", "apps/web/vite.config.ts"],
    { env: { ...process.env, WEB_PORT: String(port) }, stdio: "ignore" },
  );
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw Error("Vite exited");
    try {
      if ((await fetch(`http://127.0.0.1:${port}`)).ok) return child;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  throw Error("Vite timeout");
}
