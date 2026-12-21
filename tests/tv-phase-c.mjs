import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpeg from "ffmpeg-static";
import { tvFixture, startTVServer } from "./tv-fixture.mjs";

const shots = "/tmp/zeus-tv-phase-c";
await mkdir(shots, { recursive: true });

// Workspace preview, sort, hide/undo, hidden channels, the player channel
// panel, the ten-day guide and extra guide sources.
// A real stream, so channels only count as watched once they play.
const mediaDir = await mkdtemp(join(tmpdir(), "zeus-tv-phase-c-"));
execFileSync(ffmpeg, [
  "-hide_banner",
  "-loglevel",
  "error",
  "-f",
  "lavfi",
  "-i",
  "testsrc=size=320x180:rate=10",
  "-t",
  "20",
  "-c:v",
  "libx264",
  "-preset",
  "ultrafast",
  "-pix_fmt",
  "yuv420p",
  "-movflags",
  "+faststart",
  join(mediaDir, "file.mp4"),
]);
const media = await readFile(join(mediaDir, "file.mp4"));
const serveMedia = (route) => {
  const range = route
    .request()
    .headers()
    .range?.match(/bytes=(\d+)-(\d*)/);
  const start = range ? +range[1] : 0;
  const end = range?.[2] ? +range[2] : media.length - 1;
  return route
    .fulfill({
      status: range ? 206 : 200,
      headers: {
        "content-type": "video/mp4",
        "accept-ranges": "bytes",
        ...(range
          ? { "content-range": `bytes ${start}-${end}/${media.length}` }
          : {}),
      },
      body: media.subarray(start, end + 1),
    })
    .catch(() => {});
};
const server = await startTVServer(5195);
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});
const errors = [];
const lastStart = (fixture) => fixture.starts.at(-1);
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    reducedMotion: "reduce",
  });
  page.on("pageerror", (error) => errors.push(error.message));
  const fixture = await tvFixture(page, { media: serveMedia });
  await page.goto(
    "http://127.0.0.1:5195/tv#section=live&category=pt&play=0&name=Canal%200",
  );
  await expect(page.locator(".tv-player")).toBeVisible();

  // Catch-up from the player: a past programme opens from its start.
  await page.getByRole("button", { name: "Mais", exact: true }).click();
  await page.getByRole("button", { name: "Ver de novo", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /Ver de novo/ });
  await expect(
    dialog.getByText("Jornal da Tarde", { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: `${shots}/catchup-dialog.png` });
  await dialog
    .locator("li")
    .filter({ hasText: "Jornal da Tarde" })
    .getByRole("button", { name: "▶ Ver" })
    .click();
  // The start is aligned to the minute, so up to 59 s more than the programme.
  await expect
    .poll(() => lastStart(fixture)?.catchup?.duration ?? 0)
    .toBeGreaterThanOrEqual(4200);
  assert.ok(lastStart(fixture).catchup.duration < 4260);
  assert.equal(lastStart(fixture).catchup.start % 60000, 0);
  await expect(page.getByText("↺ A rever", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("slider", { name: "Posição no vídeo" }),
  ).toBeVisible();
  await page.screenshot({ path: `${shots}/rewind.png` });
  await page.getByRole("button", { name: "● Voltar ao direto" }).click();
  await expect.poll(() => lastStart(fixture)?.catchup).toBe(undefined);
  await expect(page.getByText("Em direto", { exact: true })).toBeVisible();

  // Start over: the programme on air, from its beginning.
  await page.getByRole("button", { name: "Mais", exact: true }).click();
  await page
    .getByRole("button", { name: "Ver desde o início", exact: true })
    .click();
  await expect.poll(() => lastStart(fixture)?.catchup?.start).toBeTruthy();
  await page.getByRole("button", { name: "● Voltar ao direto" }).click();

  // Recording from the player, then stopping it.
  await page.getByRole("button", { name: "Mais", exact: true }).click();
  await page.getByRole("button", { name: "Gravar", exact: true }).click();
  await expect.poll(() => fixture.recordings.length).toBe(1);
  assert.equal(fixture.recordings[0].channelId, "0");
  await expect(page.getByText(/^A gravar · /)).toBeVisible();
  await page.screenshot({ path: `${shots}/recording.png` });
  await page.getByRole("button", { name: "Mais", exact: true }).click();
  await page
    .getByRole("button", { name: "Parar gravação", exact: true })
    .click();
  await expect.poll(() => fixture.recordings[0].status).toBe("completed");
  await page.getByRole("button", { name: "Fechar", exact: true }).click();

  // The guide schedules a future programme with its margins.
  await page.goto("http://127.0.0.1:5195/tv#section=live&guide=1");
  await page
    .locator(".tv-guide-timeline button")
    .filter({ hasText: "Amanhã" })
    .first()
    .click();
  const info = page.getByRole("region", { name: "Programa seleccionado" });
  await info.getByRole("button", { name: "Gravar" }).click();
  await expect.poll(() => fixture.recordings.length).toBe(2);
  const scheduled = fixture.recordings[1];
  assert.equal(scheduled.status, "scheduled");
  assert.ok(scheduled.end - scheduled.start > 0);
  await expect(
    info.getByRole("button", { name: "Cancelar gravação" }),
  ).toBeVisible();
  await expect(page.locator(".tv-guide-mark--rec").first()).toBeVisible();
  await expect(page.locator(".tv-guide-archive").first()).toHaveText("↺ 7d");

  // Recordings: watch a completed one, then delete it.
  await page.getByRole("button", { name: "Gravações", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Gravações" })).toBeVisible();
  await expect(page.getByText("Agendadas", { exact: true })).toBeVisible();
  await page.screenshot({ path: `${shots}/recordings.png` });
  await page.getByRole("button", { name: "▶ Ver" }).click();
  await expect(page.locator(".tv-recording-player video")).toHaveAttribute(
    "src",
    "/api/recordings/r1/file",
  );
  await page.getByRole("button", { name: "Fechar", exact: true }).click();
  await page
    .getByRole("button", { name: /^Apagar / })
    .first()
    .click();
  await expect.poll(() => fixture.recordings.length).toBe(1);
  await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect.poll(() => fixture.recordings.length).toBe(0);
  await expect(page.getByText("Ainda não gravaste nada")).toBeVisible();
  await page.close();
  assert.deepEqual(errors, []);
  console.log(
    "TV phase C passed: catch-up dialog, rewind, back to live, start over, record/stop, guide scheduling and marks, recordings page.",
  );
} finally {
  await browser.close();
  server.kill();
}
