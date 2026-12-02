import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac } from "node:crypto";
import { fakeFetch, xtreamFixture, xtreamRoutes } from "./fixtures/xtream.js";
delete process.env.RESEND_API_KEY;
delete process.env.RESEND_FROM;
delete process.env.TURNSTILE_SECRET_KEY;
process.env.ZEUS_DATA_DIR = mkdtempSync(join(tmpdir(), "zeus-iptv-vod-"));
delete process.env.DATABASE_URL;
process.env.ZEUS_DATABASE_PATH = join(
  process.env.ZEUS_DATA_DIR!,
  "test.sqlite",
);
process.env.ZEUS_WEB_ORIGIN = "http://127.0.0.1:5174";
process.env.BETTER_AUTH_URL = "http://127.0.0.1:5174";
const { closeDatabase } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { setProviderFetch } =
  await import("../src/modules/iptv/services/provider.js");
const { setTmdbTransport } =
  await import("../src/modules/iptv/services/tmdb.js");

const TMDB_KEY = "0123456789abcdef0123456789abcdef";

function totp(secret: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of secret.toUpperCase().replace(/=+$/, ""))
    bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const bytes = Buffer.from(bits.match(/.{8}/g)!.map((s) => parseInt(s, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac("sha1", bytes).update(counter).digest();
  const off = h[19] & 15;
  return String((h.readUInt32BE(off) & 0x7fffffff) % 1e6).padStart(6, "0");
}
function client() {
  const cookies = new Map<string, string>();
  return async (path: string, body?: any, method = body ? "POST" : "GET") => {
    const response = await app.request(`http://127.0.0.1:5174/api${path}`, {
      method,
      headers: {
        origin: "http://127.0.0.1:5174",
        "content-type": "application/json",
        cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    for (const c of response.headers.getSetCookie()) {
      const pair = c.split(";")[0],
        i = pair.indexOf("=");
      cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const text = await response.text();
    return {
      status: response.status,
      body: response.headers.get("content-type")?.includes("application/json")
        ? JSON.parse(text)
        : text,
      text,
    };
  };
}

const movie = (
  id: number,
  name: string,
  category: string,
  extra: Record<string, unknown> = {},
) => ({
  stream_id: id,
  name,
  stream_icon: `https://img.test/${id}.jpg`,
  rating: "",
  added: String(1700000000 + id),
  category_id: category,
  container_extension: "mp4",
  ...extra,
});
const vodCategories = [
  { category_id: "10", category_name: "PT | Filmes" },
  { category_id: "11", category_name: "EN | Movies" },
];
const vod = [
  movie(201, "PT | Matrix (1999)", "10", { tmdb: "603", genre: "Drama" }),
  movie(202, "Matrix (1999)", "11", { genre: "Drama" }),
  movie(203, "Matrix 4K", "11", { genre: "Drama" }),
  movie(204, "Outro Filme (2010)", "10", { rating: "9", genre: "Drama" }),
  movie(205, "Sem Par", "10", { rating: "5" }),
];

const tmdbBodies: Record<string, unknown> = {
  "/3/trending/movie/week?page=1": {
    results: [
      {
        id: 603,
        title: "Matrix",
        original_title: "The Matrix",
        release_date: "1999-03-31",
        backdrop_path: "/matrix-bg.jpg",
        overview: "Neo descobre a verdade.",
        genre_ids: [28],
        vote_average: 8.24,
      },
      { id: 9, title: "Não está na lista", release_date: "2020-01-01" },
    ],
  },
  "/3/movie/popular?page=1": {
    results: [
      {
        id: 77,
        title: "Outro Filme",
        release_date: "2010-05-01",
        genre_ids: [28],
      },
    ],
  },
  "/3/genre/movie/list": { genres: [{ id: 28, name: "Ação" }] },
  "/3/movie/603": {
    id: 603,
    title: "Matrix",
    overview: "Neo descobre a verdade.",
    poster_path: "/matrix.jpg",
    backdrop_path: "/matrix-bg.jpg",
    vote_average: 8.24,
    vote_count: 25000,
    runtime: 136,
    genres: [{ name: "Ação" }, { name: "Ficção científica" }],
    credits: {
      cast: [
        { name: "Keanu Reeves", character: "Neo", profile_path: "/k.jpg" },
      ],
      crew: [
        { name: "Lana Wachowski", job: "Director" },
        { name: "Lana Wachowski", job: "Director" },
        { name: "Lilly Wachowski", job: "Screenplay" },
      ],
    },
    videos: {
      results: [
        { site: "YouTube", type: "Teaser", key: "teaser-1" },
        { site: "YouTube", type: "Trailer", key: "trailer-1" },
      ],
    },
    recommendations: {
      results: [{ id: 77, title: "Outro Filme", release_date: "2010-05-01" }],
    },
    similar: { results: [] },
    release_dates: {
      results: [
        { iso_3166_1: "PT", release_dates: [{ certification: "M/12" }] },
      ],
    },
  },
  "/3/movie/550": { id: 550, title: "Clube de Combate", vote_count: 0 },
  "/3/search/movie": {
    results: [
      { id: 550, title: "Clube de Combate", release_date: "1999-10-15" },
    ],
  },
};

function tmdbFake() {
  const calls: URL[] = [];
  const fn = async (input: string) => {
    const url = new URL(input);
    calls.push(url);
    const page = url.searchParams.get("page");
    const body =
      tmdbBodies[`${url.pathname}${page ? `?page=${page}` : ""}`] ??
      tmdbBodies[url.pathname] ??
      (page ? { results: [] } : undefined);
    return new Response(JSON.stringify(body ?? {}), {
      status: body ? 200 : 404,
      headers: { "content-type": "application/json" },
    });
  };
  return Object.assign(fn, { calls });
}

test("movies discover, sort, find versions and get TMDB extras", async () => {
  const a = client();
  const password = "test-password-very-long";
  assert.equal(
    (
      await a("/bootstrap", {
        name: "Admin Test",
        email: "admin@example.test",
        password,
      })
    ).status,
    200,
  );
  const setup = await a("/auth/two-factor/enable", { password });
  const secret = new URL(setup.body.totpURI).searchParams.get("secret")!;
  await a("/auth/two-factor/verify-totp", { code: totp(secret) });
  setProviderFetch(
    fakeFetch((url) => {
      const action = url.searchParams.get("action");
      if (action === "get_vod_categories") return vodCategories;
      if (action === "get_vod_streams") return vod;
      if (action === "get_vod_info")
        return { ...xtreamFixture.vodInfo, info: { plot: "Lista." } };
      return xtreamRoutes(url);
    }),
  );
  const list = {
    id: "l1",
    name: "Casa",
    type: "xtream",
    url: "https://tv.example.test/",
    username: "u",
    password: "segredo-123",
  };
  assert.equal((await a("/state", { iptv: [list] }, "PATCH")).status, 200);
  const prefs = (extra: Record<string, unknown>) =>
    a(
      "/state",
      {
        tv: {
          l1: {
            pinned: { live: [], movie: [], series: [] },
            order: { live: [], movie: [], series: [] },
            hidden: { live: [], movie: [], series: [] },
            shownAdult: { live: [], movie: [], series: [] },
            favorites: { live: [], movie: [], series: [] },
            progress: {},
            ...extra,
          },
        },
      },
      "PATCH",
    );

  // Without a TMDB key only the list's own rows exist.
  const plain = await a("/iptv/lists/l1/movie/discover");
  assert.equal(plain.status, 200, plain.text);
  assert.equal(plain.body.tmdb, false);
  assert.deepEqual(plain.body.trending, []);
  assert.equal(plain.body.recent[0].id, "205");
  assert.equal(plain.body.hero.length, 5);
  assert.deepEqual(
    plain.body.genres.map((g: { name: string }) => g.name),
    ["Drama"],
  );
  assert.deepEqual((await a("/iptv/lists/l1/movie/201/extra")).body, {
    extra: null,
    match: "none",
  });
  assert.equal((await a("/iptv/lists/l1/live/discover")).status, 400);

  // Versions group the same title across language folders.
  const versions = await a("/iptv/lists/l1/movie/202/versions");
  assert.equal(versions.status, 200, versions.text);
  assert.deepEqual(
    versions.body.map((v: { id: string; language?: string }) => [
      v.id,
      v.language,
    ]),
    [
      ["202", "EN"],
      ["203", "EN"],
      ["201", "PT"],
    ],
  );

  // Sorting, the unwatched filter and the language tag on listed titles.
  const byRating = await a(
    "/iptv/lists/l1/movie/categories/10?sort=rating&size=10",
  );
  assert.deepEqual(
    byRating.body.items.map((i: { id: string }) => i.id),
    ["204", "205", "201"],
  );
  assert.equal(byRating.body.items[0].language, "PT");
  await prefs({
    versionLanguage: "EN",
    progress: {
      "movie:204": { position: 50, duration: 100, updatedAt: 2 },
      "movie:201": { position: 99, duration: 100, updatedAt: 3 },
    },
  });
  const unwatched = await a(
    "/iptv/lists/l1/movie/categories/10?unwatched=1&sort=name",
  );
  assert.deepEqual(
    unwatched.body.items.map((i: { id: string }) => i.id),
    ["205"],
  );
  const recent = await a("/iptv/lists/l1/movie/categories/10?sort=recent");
  assert.deepEqual(
    recent.body.items.map((i: { id: string }) => i.id).slice(0, 2),
    ["201", "204"],
  );
  const history = await a("/iptv/lists/l1/history");
  assert.deepEqual(
    history.body.map((h: { id: string; name: string }) => [h.id, h.name]),
    [
      ["201", "PT | Matrix (1999)"],
      ["204", "Outro Filme (2010)"],
    ],
  );
  assert.equal(
    (await a("/iptv/lists/l1/movie/202/versions")).body[0].language,
    "EN",
  );

  // With a key, TMDB titles are matched to the list, the chosen language first.
  const tmdb = tmdbFake();
  setTmdbTransport(tmdb);
  await a("/state", { preferences: { tmdbKey: TMDB_KEY } }, "PATCH");
  const found = await a("/iptv/lists/l1/movie/discover");
  assert.equal(found.status, 200, found.text);
  assert.equal(found.body.tmdb, true);
  assert.deepEqual(
    found.body.trending.map((i: { id: string }) => i.id),
    ["202"],
  );
  assert.equal(found.body.hero[0].item.id, "202");
  assert.equal(
    found.body.hero[0].backdrop,
    "https://image.tmdb.org/t/p/w1280/matrix-bg.jpg",
  );
  assert.equal(found.body.hero[0].rating, 8.2);
  assert.deepEqual(found.body.hero[0].genres, ["Ação"]);
  assert.ok(!found.text.includes(TMDB_KEY));
  assert.ok(
    tmdb.calls.every((u) => u.searchParams.get("api_key") === TMDB_KEY),
  );

  const extra = await a("/iptv/lists/l1/movie/201/extra");
  assert.equal(extra.status, 200, extra.text);
  assert.equal(extra.body.match, "auto");
  const e = extra.body.extra;
  assert.equal(e.tmdbId, 603);
  assert.equal(e.certification, "M/12");
  assert.equal(e.trailer, "trailer-1");
  assert.equal(e.runtime, 136);
  assert.deepEqual(e.cast[0], {
    name: "Keanu Reeves",
    role: "Neo",
    photo: "https://image.tmdb.org/t/p/w185/k.jpg",
  });
  assert.deepEqual(e.crew, [
    { name: "Lana Wachowski", role: "Realização" },
    { name: "Lilly Wachowski", role: "Argumento" },
  ]);
  assert.deepEqual(
    e.related.map((r: { id: string }) => r.id),
    ["204"],
  );
  assert.ok(!extra.text.includes(TMDB_KEY));

  // A title without an id is searched by its cleaned name.
  tmdb.calls.length = 0;
  const searched = await a("/iptv/lists/l1/movie/205/extra");
  assert.equal(searched.body.extra.tmdbId, 550);
  const search = tmdb.calls.find((u) => u.pathname === "/3/search/movie")!;
  assert.equal(search.searchParams.get("query"), "Sem Par");

  const candidates = await a("/iptv/lists/l1/movie/tmdb-search?q=clube");
  assert.deepEqual(candidates.body, [
    { id: 550, title: "Clube de Combate", year: 1999 },
  ]);
  assert.equal((await a("/iptv/lists/l1/movie/tmdb-search?q=")).status, 400);

  // A manual choice wins; 0 turns the extra information off.
  await prefs({ tmdbMatch: { "movie:201": 550 } });
  const manual = await a("/iptv/lists/l1/movie/201/extra");
  assert.deepEqual(
    [manual.body.match, manual.body.extra.tmdbId],
    ["manual", 550],
  );
  await prefs({ tmdbMatch: { "movie:201": 0 } });
  assert.deepEqual((await a("/iptv/lists/l1/movie/201/extra")).body, {
    extra: null,
    match: "off",
  });
  assert.equal(
    (await prefs({ tmdbMatch: { "live:1": 3 } })).status,
    400,
    "only movies and series take a TMDB match",
  );

  // TMDB failures keep the page usable and say why.
  setTmdbTransport(async () => new Response("{}", { status: 401 }));
  const refused = await a("/iptv/lists/l1/movie/discover");
  assert.equal(refused.status, 200);
  assert.equal(
    refused.body.error,
    "O TMDB recusou a chave. Confirma-a na Conta.",
  );
  assert.equal(refused.body.recent.length, 5);
  setTmdbTransport();
});

test.after(async () => {
  await closeDatabase();
});
