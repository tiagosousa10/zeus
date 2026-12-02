import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac } from "node:crypto";
delete process.env.RESEND_API_KEY;
delete process.env.RESEND_FROM;
delete process.env.TURNSTILE_SECRET_KEY;
process.env.ZEUS_DATA_DIR = mkdtempSync(join(tmpdir(), "zeus-recordings-"));
delete process.env.DATABASE_URL;
process.env.ZEUS_DATABASE_PATH = join(process.env.ZEUS_DATA_DIR, "t.sqlite");
process.env.ZEUS_WEB_ORIGIN = "http://127.0.0.1:5174";
process.env.BETTER_AUTH_URL = "http://127.0.0.1:5174";
const { closeDatabase } = await import("../src/db/client.js");
const { app } = await import("../src/app.js");
const { captureStream } = await import("../src/modules/recordings/recorder.js");
const { setRecordingTestHooks, tick, stopRecordings } =
  await import("../src/modules/recordings/service.js");

const chunks = (parts: number[], endless = false) =>
  new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = parts.shift();
      if (next !== undefined) controller.enqueue(new Uint8Array(next).fill(71));
      else if (!endless) controller.close();
      else await new Promise((r) => setTimeout(r, 20));
    },
  });

test("capture appends reconnections until the end time and stops on abort", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zeus-capture-"));
  let opens = 0;
  const first = await captureStream({
    open: async () => {
      opens++;
      return new Response(chunks([100, 50]));
    },
    file: join(dir, "a.ts"),
    until: Date.now() + 300,
    signal: new AbortController().signal,
    retryDelay: 1,
    attempts: 3,
  });
  assert.ok(opens > 3, "connections that deliver video keep reconnecting");
  assert.equal(first.bytes, opens * 150);
  assert.equal(first.complete, true);
  assert.equal(readFileSync(join(dir, "a.ts")).length, first.bytes);
  let empty = 0;
  const cut = await captureStream({
    open: async () => {
      empty++;
      return new Response(empty === 1 ? chunks([188]) : chunks([]));
    },
    file: join(dir, "d.ts"),
    until: Date.now() + 60_000,
    signal: new AbortController().signal,
    retryDelay: 1,
    attempts: 2,
  });
  assert.deepEqual(cut, { bytes: 188, complete: false }, "a cut is reported");
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 80);
  const live = await captureStream({
    open: async () => new Response(chunks([10], true)),
    file: join(dir, "b.ts"),
    until: Date.now() + 60_000,
    signal: stop.signal,
  });
  assert.equal(live.bytes, 10, "stopping keeps what was captured");
  await assert.rejects(
    captureStream({
      open: async () => new Response("no", { status: 403 }),
      file: join(dir, "c.ts"),
      until: Date.now() + 10_000,
      signal: new AbortController().signal,
      retryDelay: 1,
      attempts: 2,
    }),
    /403/,
  );
});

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
    body?: unknown,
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
    };
  };
}

test("a member schedules, records, stops, plays back and deletes a recording", async () => {
  const a = client();
  const password = "test-password-very-long";
  assert.equal(
    (
      await a("/bootstrap", {
        name: "Rec",
        email: "rec@example.test",
        password,
      })
    ).status,
    200,
  );
  const setup = await a("/auth/two-factor/enable", { password });
  const secret = new URL(setup.body.totpURI).searchParams.get("secret")!;
  await a("/auth/two-factor/verify-totp", { code: totp(secret) });
  const list = {
    id: "l1",
    name: "Casa",
    type: "m3u",
    url: "https://tv.example.test/list.m3u",
  };
  assert.equal((await a("/state", { iptv: [list] }, "PATCH")).status, 200);

  let now = Date.parse("2026-12-01T20:00:00Z");
  setRecordingTestHooks({
    now: () => now,
    open: async () => async () => new Response(chunks([188, 188], true)),
  });
  const input = {
    listId: "l1",
    channelId: "c1",
    channelName: "RTP1",
    title: "Telejornal",
    start: now + 60_000,
    end: now + 3_600_000,
  };
  assert.equal(
    (await a("/recordings", { ...input, end: now - 1 })).status,
    400,
  );
  const created = await a("/recordings", input);
  assert.equal(created.status, 201);
  const id = created.body.recording.id;
  assert.equal(created.body.recording.status, "scheduled");
  assert.equal(
    (await a("/recordings", { ...input, start: now + 1_800_000 })).status,
    409,
    "the same channel cannot be recorded twice at once",
  );
  assert.equal(await tick(), 0, "not due yet");
  now += 61_000;
  assert.equal(await tick(), 1);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal((await a("/recordings")).body[0].status, "recording");
  assert.equal((await a(`/recordings/${id}/stop`, {})).status, 200);
  for (let i = 0; i < 50; i++) {
    if ((await a("/recordings")).body[0].status !== "recording") break;
    await new Promise((r) => setTimeout(r, 50));
  }
  const [done] = (await a("/recordings")).body;
  assert.equal(done.status, "completed");
  assert.ok(done.size >= 376);
  const part = await a(`/recordings/${id}/file`, undefined, "GET", {
    range: "bytes=0-99",
  });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), `bytes 0-99/${done.size}`);
  const tail = await a(`/recordings/${id}/file`, undefined, "GET", {
    range: "bytes=-100",
  });
  assert.equal(
    tail.headers.get("content-range"),
    `bytes ${done.size - 100}-${done.size - 1}/${done.size}`,
  );
  assert.equal((await a("/recordings/nope/file")).status, 404);
  assert.equal((await a(`/recordings/${id}`, undefined, "DELETE")).status, 200);
  assert.deepEqual((await a("/recordings")).body, []);
  // Scheduled ones are cancelled outright.
  const later = await a("/recordings", { ...input, start: now + 600_000 });
  await a(`/recordings/${later.body.recording.id}/stop`, {});
  assert.deepEqual((await a("/recordings")).body, []);
  stopRecordings();
  await closeDatabase();
});
