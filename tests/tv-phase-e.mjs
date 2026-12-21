import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpeg from "ffmpeg-static";
import { tvFixture, startTVServer } from "./tv-fixture.mjs";

const shots = "/tmp/zeus-tv-phase-e";
await mkdir(shots, { recursive: true });

// A real stream, so every screen really plays.
const mediaDir = await mkdtemp(join(tmpdir(), "zeus-tv-phase-e-"));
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
const server = await startTVServer(5199);
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});
const errors = [];
const multi = (page) => page.getByRole("dialog", { name: "Multi-ecrã" });
const cell = (page, i) => page.locator(`.tv-multi-cell[data-screen="${i}"]`);
const playingIn = (page, i) =>
  expect
    .poll(() =>
      cell(page, i)
        .locator("video")
        .evaluate((v) => v.currentTime > 0 && !v.paused)
        .catch(() => false),
    )
    .toBe(true);
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  page.on("pageerror", (error) => errors.push(error.message));
  const fixture = await tvFixture(page, { media: serveMedia });
  const prefs = () => fixture.getState().tv?.fixture ?? {};
  await page.goto("http://127.0.0.1:5199/tv#section=live&category=pt");
  await page.getByRole("button", { name: "Multi-ecrã", exact: true }).click();
  await expect(multi(page)).toBeVisible();
  await expect(page.locator(".tv-multi-cell.is-empty")).toHaveCount(4);
  await expect(page.getByText("0 de 4 ligações")).toBeVisible();

  // Choose channels from a folder and from search (the index pads numbers).
  await cell(page, 0).click();
  const picker = page.getByRole("complementary", {
    name: "Canal para o ecrã 1",
  });
  await picker.getByRole("button", { name: /Canal 3\b/ }).click();
  await expect
    .poll(() => fixture.starts.at(-1))
    .toMatchObject({
      id: "3",
      screen: 0,
    });
  await playingIn(page, 0);
  await cell(page, 1).click();
  await page.getByLabel("Procurar canal").fill("00007");
  await page
    .getByRole("complementary", { name: "Canal para o ecrã 2" })
    .getByRole("button", { name: /Canal 00007/ })
    .first()
    .click();
  await expect
    .poll(() => fixture.starts.at(-1))
    .toMatchObject({
      id: "7",
      screen: 1,
    });
  await playingIn(page, 1);
  await expect(cell(page, 1)).toContainText("Canal 00007");
  await expect(page.getByText("2 de 4 ligações")).toBeVisible();

  // Only the focused screen is heard; keys move the sound.
  const muted = (i) =>
    cell(page, i)
      .locator("video")
      .evaluate((v) => v.muted);
  await expect.poll(() => muted(0)).toBe(true);
  await expect.poll(() => muted(1)).toBe(false);
  await page.keyboard.press("1");
  await expect(cell(page, 0)).toHaveClass(/is-focus/);
  await expect.poll(() => muted(0)).toBe(false);
  await expect.poll(() => muted(1)).toBe(true);
  await page.screenshot({ path: `${shots}/grid-2x2.png` });

  // Promote screen 2 to the main screen; sound follows the channel.
  await page.keyboard.press("2");
  await page.keyboard.press("p");
  await expect(cell(page, 0)).toContainText("Canal 00007");
  await expect(cell(page, 1)).toContainText("Canal 00003");
  await expect(cell(page, 0)).toHaveClass(/is-focus/);
  await playingIn(page, 0);

  // Bigger layouts keep the channels and respect the list's limit.
  await page.getByRole("radio", { name: "Layout 1 grande e 5" }).click();
  await expect(page.locator(".tv-multi-cell")).toHaveCount(6);
  await expect(page.locator(".tv-multi-cell.is-blocked")).toHaveCount(2);
  await expect(
    page.getByRole("status").filter({ hasText: "4 ligações" }),
  ).toBeVisible();
  await expect(cell(page, 0)).toContainText("Canal 00007");
  await page.screenshot({ path: `${shots}/layout-1-5.png` });

  // A provider refusing one more connection only affects that screen.
  fixture.limitNextScreen();
  await cell(page, 2).click();
  await page
    .getByRole("complementary", { name: "Canal para o ecrã 3" })
    .getByRole("button", { name: /Canal 5\b/ })
    .click();
  await expect(cell(page, 2)).toContainText("A tua lista permite 2 ligações");
  await playingIn(page, 0);

  // Full screen for one channel; Esc returns to the grid without stopping others.
  const stopsBefore = fixture.stops.length;
  await page.keyboard.press("1");
  await page.keyboard.press("f");
  await expect(cell(page, 0)).toHaveClass(/is-expanded/);
  await page.screenshot({ path: `${shots}/expanded.png` });
  await page.keyboard.press("Escape");
  await expect(cell(page, 0)).not.toHaveClass(/is-expanded/);
  assert.equal(fixture.stops.length, stopsBefore);

  // The screen menu closes a screen and stops only its stream.
  await cell(page, 1).click({ button: "right" });
  await page.getByRole("menuitem", { name: /Fechar ecrã/ }).click();
  await expect(cell(page, 1)).toHaveClass(/is-empty/);
  await expect.poll(() => fixture.stops.length).toBeGreaterThan(stopsBefore);
  await expect
    .poll(() => prefs().multi?.screens?.slice(0, 3))
    .toEqual(["7", null, "5"]);

  // Leaving stops every screen; coming back offers the last session.
  await page.getByRole("button", { name: "✕ Sair" }).click();
  await expect(multi(page)).toHaveCount(0);
  await expect.poll(() => page.locator("video").count()).toBe(0);
  await page.getByRole("button", { name: "Multi-ecrã", exact: true }).click();
  await expect(page.getByText("ÚLTIMA SESSÃO")).toBeVisible();
  await page.screenshot({ path: `${shots}/entry.png` });
  await page.getByRole("button", { name: "▶ Restaurar" }).click();
  await expect(cell(page, 0)).toContainText("Canal 00007");
  await playingIn(page, 0);
  await page.getByRole("button", { name: "✕ Sair" }).click();

  // From the player, the channel playing opens in the grid.
  await page.goto(
    "http://127.0.0.1:5199/tv#section=live&category=pt&play=9&name=Canal%209",
  );
  await expect(page.locator(".tv-player")).toBeVisible();
  await page.getByRole("button", { name: "Mais", exact: true }).click();
  await page.getByRole("button", { name: "Abrir em multi-ecrã" }).click();
  await expect(multi(page)).toBeVisible();
  // It goes straight to the grid, on the first screen, beside the saved ones.
  await expect(cell(page, 0)).toContainText("Canal 00009");
  await expect(cell(page, 2)).toContainText("Canal 00005");
  await expect(page.locator(".tv-player")).toHaveCount(0);
  await playingIn(page, 0);

  // Esc closes the channel picker even with its search focused.
  await page.keyboard.press("c");
  await expect(page.getByLabel("Procurar canal")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".tv-multi-picker")).toHaveCount(0);

  // A change right before leaving is still saved.
  await page.keyboard.press("x");
  await page.getByRole("button", { name: "✕ Sair" }).click();
  await expect
    .poll(() => prefs().multi?.screens?.slice(0, 3))
    .toEqual([null, null, "5"]);
  await page.getByRole("button", { name: "Multi-ecrã", exact: true }).click();

  // Phones show two screens stacked inside the width.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Começar vazio" }).click();
  await expect(page.locator(".tv-multi-cell.is-empty:visible")).toHaveCount(2);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    "no horizontal scroll on phones",
  );
  await page.screenshot({ path: `${shots}/multi-390.png` });
  await page.close();
  assert.deepEqual(errors, []);
  console.log(
    "TV phase E passed: layouts, channel picker and search, focused sound, promote, list limit, provider refusal, full screen, screen menu, session restore, open from player, phone layout.",
  );
} finally {
  await browser.close();
  server.kill();
}
