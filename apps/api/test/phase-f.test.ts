import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac } from "node:crypto";
import { fakeFetch, xtreamRoutes } from "./fixtures/xtream.js";
delete process.env.RESEND_API_KEY;
delete process.env.RESEND_FROM;
delete process.env.TURNSTILE_SECRET_KEY;
process.env.ZEUS_DATA_DIR = mkdtempSync(join(tmpdir(), "zeus-phase-f-"));
delete process.env.DATABASE_URL;
process.env.ZEUS_DATABASE_PATH = join(process.env.ZEUS_DATA_DIR!, "t.sqlite");
process.env.ZEUS_WEB_ORIGIN = "http://127.0.0.1:5174";
process.env.BETTER_AUTH_URL = "http://127.0.0.1:5174";
process.env.ZEUS_DOWNLOADS = "1";
const { closeDatabase } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { setProviderFetch } =
  await import("../src/modules/iptv/services/provider.js");
const { setOpenSubtitlesFetch } =
  await import("../src/modules/addons/opensubtitles.js");
const { setAddressCheck } = await import("../src/lib/safe-fetch.js");
const downloads = await import("../src/modules/downloads/service.js");
const { getState } = await import("../src/modules/member/service.js");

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
  return async (
    path: string,
    body?: any,
    method = body ? "POST" : "GET",
    headers: Record<string, string> = {},
  ) => {
    const response = await app.request(`http://127.0.0.1:5174/api${path}`, {
      method,
      headers: {
        origin: "http://127.0.0.1:5174",
        "content-type": "application/json",
        cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        ...headers,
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
      headers: response.headers,
      body: response.headers.get("content-type")?.includes("application/json")
        ? JSON.parse(text)
        : text,
      text,
    };
  };
}
async function member() {
  const a = client();
  const password = "test-password-very-long";
  await a("/bootstrap", {
    name: "Admin Test",
    email: "admin@example.test",
    password,
  });
  const setup = await a("/auth/two-factor/enable", { password });
  const secret = new URL(setup.body.totpURI).searchParams.get("secret")!;
  await a("/auth/two-factor/verify-totp", { code: totp(secret) });
  return { a, userId: (await a("/session")).body.user.id as string };
}

// A second list on another provider with the same content under other names.
const other = {
  live: [
    {
      stream_id: 901,
      name: "PT | RTP 1 FHD",
      category_id: "1",
      epg_channel_id: "",
    },
  ],
  vod: [
    {
      stream_id: 902,
      name: "EN | Filme A",
      category_id: "10",
      container_extension: "mkv",
    },
  ],
  series: [{ series_id: 903, name: "Série X", category_id: "20" }],
  seriesInfo: {
    info: { name: "Série X" },
    episodes: {
      "1": [
        {
          id: "9031",
          episode_num: 1,
          season: 1,
          title: "Piloto",
          container_extension: "mp4",
        },
      ],
    },
  },
};

test("phase F: sources, OpenSubtitles and downloads", async (t) => {
  const { a, userId } = await member();
  const lists = [
    {
      id: "l1",
      name: "Casa",
      type: "xtream",
      url: "https://tv.example.test/",
      username: "u",
      password: "segredo-123",
    },
    {
      id: "l2",
      name: "Viagem",
      type: "xtream",
      url: "https://other.example.test/",
      username: "u",
      password: "outro-456",
    },
  ];
  setProviderFetch(
    fakeFetch((url) => {
      const action = url.searchParams.get("action");
      if (url.hostname === "other.example.test") {
        if (action === "get_live_streams") return other.live;
        if (action === "get_vod_streams") return other.vod;
        if (action === "get_series") return other.series;
        if (action === "get_series_info") return other.seriesInfo;
      }
      return xtreamRoutes(url);
    }),
  );
  assert.equal((await a("/state", { iptv: lists }, "PATCH")).status, 200);

  await t.test("the same content is found in the other lists", async () => {
    // A list never opened is not downloaded just to look for alternatives.
    const cold = await a("/iptv/lists/l1/live/101/sources");
    assert.deepEqual(cold.body, []);
    assert.equal((await a("/iptv/lists/l2")).status, 200);
    assert.equal((await a("/iptv/lists/l2/series/903")).status, 200);
    const live = await a("/iptv/lists/l1/live/101/sources");
    assert.equal(live.status, 200, live.text);
    assert.deepEqual(live.body, [
      { listId: "l2", listName: "Viagem", id: "901", name: "PT | RTP 1 FHD" },
    ]);
    const movie = await a("/iptv/lists/l1/movie/201/sources");
    assert.deepEqual(
      movie.body.map((s: { id: string }) => s.id),
      ["902"],
    );
    const series = await a("/iptv/lists/l1/series/301/sources?episode=4001");
    assert.equal(series.status, 200, series.text);
    assert.equal(series.body[0]?.episodeId, "9031");
    assert.equal((await a("/iptv/lists/l1/series/301/sources")).status, 400);
    assert.ok(!live.text.includes("outro-456"));
  });

  await t.test(
    "OpenSubtitles keeps its password private and finds subtitles",
    async () => {
      const saved = await a(
        "/state",
        {
          preferences: {
            openSubtitles: {
              key: "abcdef0123456789abcdef01",
              username: "tiago",
              password: "segredo-os",
            },
          },
        },
        "PATCH",
      );
      assert.deepEqual(saved.body.preferences.openSubtitles, {
        key: "abcdef0123456789abcdef01",
        username: "tiago",
        passwordSet: true,
      });
      assert.ok(!saved.text.includes("segredo-os"));
      // The client sends preferences back without the password: it stays stored.
      await a(
        "/state",
        { preferences: { ...saved.body.preferences, subtitleSize: "large" } },
        "PATCH",
      );
      assert.equal(
        (await getState(userId)).preferences.openSubtitles.password,
        "segredo-os",
      );
      // Another user never inherits the previous user's password.
      await a(
        "/state",
        {
          preferences: {
            openSubtitles: {
              key: "abcdef0123456789abcdef01",
              username: "outra",
            },
          },
        },
        "PATCH",
      );
      assert.equal(
        (await getState(userId)).preferences.openSubtitles.password,
        undefined,
      );
      await a(
        "/state",
        {
          preferences: {
            openSubtitles: {
              key: "abcdef0123456789abcdef01",
              username: "tiago",
              password: "segredo-os",
            },
          },
        },
        "PATCH",
      );

      const server = createServer((_, res) => {
        res.setHeader("content-type", "text/plain");
        res.end("1\r\n00:00:01,000 --> 00:00:02,000\r\nOlá\r\n");
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      const restore = setAddressCheck(() => true);
      const port = (server.address() as { port: number }).port;
      const calls: { url: string; init?: RequestInit }[] = [];
      setOpenSubtitlesFetch(async (url, init) => {
        calls.push({ url, init });
        const path = new URL(url).pathname;
        const body = path.endsWith("/subtitles")
          ? {
              data: [
                {
                  attributes: {
                    language: "pt-PT",
                    release: "Filme.A.2021.1080p",
                    fps: 23.976,
                    download_count: 900,
                    from_trusted: true,
                    files: [{ file_id: 77 }],
                  },
                },
              ],
            }
          : path.endsWith("/login")
            ? { token: "jwt-token" }
            : { link: `http://127.0.0.1:${port}/77.srt`, remaining: 19 };
        return new Response(JSON.stringify(body), { status: 200 });
      });
      try {
        const found = await a(
          "/subtitles/online?query=Filme%20A&year=2021&languages=pt-pt",
        );
        assert.equal(found.status, 200, found.text);
        assert.deepEqual(found.body, [
          {
            fileId: 77,
            language: "pt-PT",
            release: "Filme.A.2021.1080p",
            fps: 23.976,
            downloads: 900,
            hearingImpaired: false,
            trusted: true,
          },
        ]);
        const search = new URL(calls[0].url);
        assert.equal(search.searchParams.get("query"), "filme a");
        assert.equal(
          (calls[0].init?.headers as Record<string, string>)["Api-Key"],
          "abcdef0123456789abcdef01",
        );
        const file = await a("/subtitles/online/77");
        assert.equal(file.status, 200, file.text);
        assert.match(file.text, /^WEBVTT/);
        assert.equal(file.headers.get("x-subtitles-remaining"), "19");
        const login = calls.find((c) => c.url.endsWith("/login"))!;
        assert.match(String(login.init?.body), /segredo-os/);
        const download = calls.find((c) => c.url.endsWith("/download"))!;
        assert.equal(
          (download.init?.headers as Record<string, string>).Authorization,
          "Bearer jwt-token",
        );
        // A second request is served from disk without spending quota.
        const before = calls.length;
        assert.equal((await a("/subtitles/online/77")).status, 200);
        assert.equal(calls.length, before);
        assert.equal(
          (await a("/subtitles/online?query=&languages=pt-pt")).status,
          400,
        );
        setOpenSubtitlesFetch(async () => new Response("{}", { status: 401 }));
        const refused = await a("/subtitles/online?query=x");
        assert.equal(refused.status, 400);
        assert.match(refused.body.error, /recusou/);
      } finally {
        restore();
        server.close();
        setOpenSubtitlesFetch();
      }
    },
  );

  await t.test(
    "downloads queue, resume after a drop and serve the file",
    async () => {
      const full = Buffer.alloc(64 * 1024, 7);
      full.write("ZEUS", 0);
      const ranges: (string | undefined)[] = [];
      let drop = true;
      downloads.setDownloadTestHooks({
        open: async (_item, headers) => {
          ranges.push(headers.range);
          const from = Number(headers.range?.match(/bytes=(\d+)-/)?.[1] ?? 0);
          const part = full.subarray(from);
          // The connection drops after part of the file reached the disk.
          let sent = false;
          const body = drop
            ? new ReadableStream({
                async pull(c) {
                  if (!sent) {
                    sent = true;
                    c.enqueue(part.subarray(0, 20 * 1024));
                    return;
                  }
                  await new Promise((r) => setTimeout(r, 30));
                  c.error(new Error("socket hang up"));
                },
              })
            : new ReadableStream({
                start(c) {
                  c.enqueue(part);
                  c.close();
                },
              });
          return new Response(body, {
            status: from ? 206 : 200,
            headers: {
              "content-length": String(part.length),
              ...(from
                ? {
                    "content-range": `bytes ${from}-${full.length - 1}/${full.length}`,
                  }
                : {}),
            },
          });
        },
      });
      assert.equal(
        (await a("/downloads", { listId: "l1", section: "series", id: "301" }))
          .status,
        400,
        "an episode is needed for series",
      );
      const added = await a("/downloads", {
        listId: "l1",
        section: "movie",
        id: "201",
      });
      assert.equal(added.status, 201, added.text);
      await downloads.pump();
      let list = await a("/downloads");
      assert.equal(list.body.enabled, true);
      assert.equal(list.body.items[0].status, "failed");
      drop = false;
      await a(`/downloads/${added.body.id}/resume`, {});
      await downloads.pump();
      list = await a("/downloads");
      const item = list.body.items[0];
      assert.equal(item.status, "done", JSON.stringify(item));
      assert.equal(item.total, full.length);
      assert.deepEqual(ranges, [undefined, `bytes=${20 * 1024}-`]);
      assert.ok(!("userId" in item) && !list.text.includes("segredo-123"));
      const file = await a(`/downloads/${item.id}/file`, undefined, "GET", {
        range: "bytes=0-3",
      });
      assert.equal(file.status, 206);
      assert.equal(file.text, "ZEUS");
      assert.deepEqual(
        readFileSync(
          join(process.env.ZEUS_DATA_DIR!, "downloads", `${item.id}.mp4`),
        ),
        full,
      );
      // Asking again for the same title returns the existing download.
      const again = await a("/downloads", {
        listId: "l1",
        section: "movie",
        id: "201",
      });
      assert.equal(again.body.id, item.id);

      // Pausing stops the transfer; closing the app keeps it for next time.
      downloads.setDownloadTestHooks({
        open: async (_item, _headers, signal) =>
          new Response(
            new ReadableStream({
              start(c) {
                c.enqueue(new Uint8Array(1024));
                signal.addEventListener("abort", () =>
                  c.error(new Error("aborted")),
                );
              },
            }),
            { status: 200, headers: { "content-length": "999999" } },
          ),
      });
      const ep = await a("/downloads", {
        listId: "l1",
        section: "series",
        id: "301",
        episodeId: "4001",
      });
      assert.equal(ep.status, 201, ep.text);
      assert.match(ep.body.subtitle, /^T1 E1/);
      const running = downloads.pump();
      await new Promise((r) => setTimeout(r, 50));
      await a(`/downloads/${ep.body.id}/pause`, {});
      await running;
      list = await a("/downloads");
      assert.equal(
        list.body.items.find((d: { id: string }) => d.id === ep.body.id).status,
        "paused",
      );
      const removed = await a(`/downloads/${item.id}`, undefined, "DELETE");
      assert.equal(removed.status, 200);
      assert.equal((await a(`/downloads/${item.id}/file`)).status, 404);

      process.env.ZEUS_DOWNLOADS = "0";
      assert.deepEqual((await a("/downloads")).body, {
        enabled: false,
        items: [],
      });
      assert.equal(
        (await a("/downloads", { listId: "l1", section: "movie", id: "202" }))
          .status,
        503,
      );
      process.env.ZEUS_DOWNLOADS = "1";
    },
  );
});

test.after(async () => {
  downloads.stopDownloads();
  await closeDatabase();
});
