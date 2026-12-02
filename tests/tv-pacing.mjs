import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpeg from "ffmpeg-static";
import { tvFixture, startTVServer } from "./tv-fixture.mjs";

const shots = "/tmp/zeus-tv-pacing";
await mkdir(shots, { recursive: true });

// A real stream, so every opened channel really plays.
const mediaDir = await mkdtemp(join(tmpdir(), "zeus-tv-pacing-"));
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
const server = await startTVServer(5203);
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});
const errors = [];
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() =>
    localStorage.setItem("zeus-tv-live-layout", "workspace"),
  );
  const fixture = await tvFixture(page, { media: serveMedia });
  await page.goto("http://127.0.0.1:5203/tv#section=live&category=pt");
  const cards = page.locator(".tv-channel-main");
  await cards.first().waitFor();

  // Moving through the Workspace previews only the channel the member stops on.
  const before = fixture.starts.length;
  await cards.nth(1).click();
  await cards.nth(2).click();
  await cards.nth(3).click();
  await expect.poll(() => fixture.starts.length).toBe(before + 1);
  assert.equal(fixture.starts.at(-1).id, "3");
  await page.waitForTimeout(1000);
  assert.equal(fixture.starts.length, before + 1, "one stream for three moves");

  // Zapping: holding ↓ opens a single stream for the channel reached.
  await cards.nth(3).click();
  await expect(page.locator(".tv-player:not(.zp--mini)")).toBeVisible();
  await page.locator(".tv-player").focus();
  const zapStart = fixture.starts.length;
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
  await expect(page.locator(".zp-number")).toContainText("Canal 6");
  await expect.poll(() => fixture.starts.length).toBe(zapStart + 1);
  assert.equal(fixture.starts.at(-1).id, "6");
  await page.waitForTimeout(1000);
  assert.equal(fixture.starts.length, zapStart + 1, "one stream for three ↓");

  // When the server paces new streams, the player waits instead of failing.
  fixture.paceNextPlay();
  await page.locator(".tv-player").focus();
  await page.keyboard.press("ArrowDown");
  await expect
    .poll(() => fixture.starts.length, { timeout: 8000 })
    .toBe(zapStart + 3);
  assert.equal(fixture.starts.at(-1).id, "7");
  await expect(page.locator(".zp-error, .tv-player-error")).toHaveCount(0);
  await page.getByRole("button", { name: "Fechar", exact: true }).click();

  // A double click opens the player once; the waiting preview never shrinks it back.
  await page.waitForTimeout(1200);
  const twice = fixture.starts.length;
  await cards.nth(10).click();
  await cards.nth(10).click();
  await expect(page.locator(".tv-player:not(.zp--mini)")).toBeVisible();
  await page.waitForTimeout(1200);
  await expect(page.locator(".zp--inline")).toHaveCount(0);
  assert.equal(
    fixture.starts.length - twice,
    1,
    "one stream for a double click",
  );
  await page.getByRole("button", { name: "Fechar", exact: true }).click();

  // Several presses can cross into the next page and land on the right channel.
  await page.waitForTimeout(1200);
  await page.goto(
    "http://127.0.0.1:5203/tv#section=live&category=pt&play=46&name=Canal%2046",
  );
  await expect(page.locator(".tv-player")).toBeVisible();
  await page.locator(".tv-player").focus();
  await page.waitForTimeout(1200);
  const cross = fixture.starts.length;
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => fixture.starts.length).toBe(cross + 1);
  assert.equal(
    fixture.starts.at(-1).id,
    "48",
    "two down from 46 is 48, on page 2",
  );
  await page.close();
  assert.deepEqual(errors, []);
  console.log(
    "TV pacing passed: workspace preview waits, zapping opens one stream, server pacing is waited out.",
  );
} finally {
  await browser.close();
  server.kill();
}
