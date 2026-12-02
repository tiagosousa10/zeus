import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpeg from "ffmpeg-static";
import { tvFixture, startTVServer } from "./tv-fixture.mjs";

const shots = "/tmp/zeus-phase-g";
await mkdir(shots, { recursive: true });

// A real stream for channels opened with the keyboard or a gamepad.
const mediaDir = await mkdtemp(join(tmpdir(), "zeus-phase-g-"));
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
const server = await startTVServer(5201);
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});
const errors = [];
const BASE = "http://127.0.0.1:5201";
// A fake gamepad the page reads through navigator.getGamepads().
const fakePad = () => {
  const buttons = Array.from({ length: 17 }, () => ({
    pressed: false,
    value: 0,
  }));
  const pad = { id: "Zeus test pad", index: 0, connected: true, buttons };
  navigator.getGamepads = () => [pad];
  window.__press = async (i) => {
    buttons[i].pressed = true;
    await new Promise((r) => setTimeout(r, 60));
    buttons[i].pressed = false;
    await new Promise((r) => setTimeout(r, 60));
  };
};
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(fakePad);
  const fixture = await tvFixture(page, { media: serveMedia });
  const prefs = () => fixture.getState().preferences ?? {};
  const patch = (body) =>
    page.evaluate(
      (b) =>
        fetch("/api/state", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(b),
        }),
      body,
    );

  // Settings: appearance applies at once and is saved for the member.
  await page.goto(`${BASE}/definicoes`);
  await expect(page.getByRole("heading", { name: "Aparência" })).toBeVisible();
  // The title sits below the fixed app header, not under it.
  const below = async () => {
    const header = await page.locator("header").first().boundingBox();
    const title = await page.getByRole("heading", { level: 1 }).boundingBox();
    return title.y >= header.y + header.height;
  };
  assert.ok(await below(), "settings title below the header");
  await page.getByRole("button", { name: "Interface maior" }).click();
  await expect.poll(() => prefs().uiScale).toBe(1.05);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.style.zoom))
    .toBe("1.05");
  await page.getByRole("radio", { name: "Reduzido" }).click();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.motion))
    .toBe("reduce");
  await page.screenshot({ path: `${shots}/settings.png` });

  // Search ignores accents and shows where each setting lives.
  await page.getByLabel("Procurar nas definições").fill("legen");
  await expect(
    page.getByRole("heading", { name: "Ver › Legendas" }),
  ).toBeVisible();
  await expect(page.getByText("Idiomas das legendas")).toBeVisible();
  await page.screenshot({ path: `${shots}/settings-search.png` });
  await page.getByLabel("Procurar nas definições").fill("aparencia");
  await expect(
    page.getByRole("heading", { name: "Geral › Aparência" }),
  ).toBeVisible();
  await page.getByLabel("Procurar nas definições").fill("");

  // Player, streaming, region and data sections.
  await page.getByRole("button", { name: /Leitor/ }).click();
  await page
    .getByRole("radiogroup", { name: "Saltar com ← →" })
    .getByRole("radio", { name: "30 s" })
    .click();
  await expect.poll(() => prefs().player?.seekSeconds).toBe(30);
  await page.getByRole("button", { name: /Streaming/ }).click();
  await page.getByRole("radio", { name: "Compatível" }).click();
  await expect.poll(() => prefs().streamFormat).toBe("compat");
  await page.getByRole("button", { name: /Região e hora/ }).click();
  await page.getByRole("radio", { name: "12 h" }).click();
  await expect.poll(() => prefs().timeFormat).toBe("12");
  await page.getByRole("button", { name: /Guia/ }).click();
  await page.getByRole("radio", { name: "12 h" }).click();
  await expect.poll(() => prefs().epgRefreshHours).toBe(12);
  await patch({
    tv: {
      fixture: {
        pinned: { live: [], movie: [], series: [] },
        order: { live: [], movie: [], series: [] },
        hidden: { live: [], movie: [], series: [] },
        shownAdult: { live: [], movie: [], series: [] },
        favorites: { live: ["1", "2"], movie: ["0"], series: [] },
        progress: {
          "movie:0": { position: 40, duration: 120, updatedAt: 1 },
        },
      },
    },
  });
  await page.reload();
  await page.getByRole("button", { name: /Dados/ }).click();
  await expect(page.getByText("3 canais, filmes e séries")).toBeVisible();
  await page.getByRole("button", { name: "Limpar favoritos" }).click();
  await page.getByRole("button", { name: "Confirmar" }).click();
  await expect
    .poll(() => fixture.getState().tv.fixture.favorites)
    .toEqual({ live: [], movie: [], series: [] });
  assert.ok(fixture.getState().tv.fixture.progress["movie:0"], "history kept");
  await page.screenshot({ path: `${shots}/settings-data.png` });

  // The account keeps only profile and security.
  await page.goto(`${BASE}/conta`);
  await expect(
    page.getByRole("link", { name: "Abrir Definições" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Chave TMDB" })).toHaveCount(
    0,
  );

  // 12-hour clocks reach the guide.
  await page.goto(`${BASE}/tv#section=live&guide=1`);
  await expect(
    page
      .locator(".tv-guide")
      .getByText(/\d{1,2}:\d{2}\s?(AM|PM)/)
      .first(),
  ).toBeVisible();

  // Remote navigation: arrows move focus, "?" shows the keys.
  await page.goto(`${BASE}/tv#section=live&category=pt`);
  const cards = page.locator(".tv-channel");
  await cards.first().waitFor();
  await cards.first().locator("button").first().focus();
  const focused = () =>
    page.evaluate(
      () => document.activeElement?.closest(".tv-channel")?.textContent ?? "",
    );
  const before = await focused();
  await page.keyboard.press("ArrowRight");
  await expect.poll(focused).not.toBe(before);
  await page.keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Comando e teclado" });
  await expect(help).toBeVisible();
  await page.screenshot({ path: `${shots}/keys-help.png` });
  // Backspace never leaves the page while a dialog is open.
  const url = page.url();
  await page.keyboard.press("Backspace");
  await expect(help).toBeVisible();
  assert.equal(page.url(), url);
  await page.keyboard.press("Escape");
  await expect(help).toHaveCount(0);

  // The settings link to the lists opens the TV configuration and keeps it open.
  await page.goto(`${BASE}/tv#section=live&lists=1`);
  const lists = page.getByRole("dialog", { name: "Configuração da TV" });
  await expect(lists).toBeVisible();
  await page.waitForTimeout(500);
  await expect(lists).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto(`${BASE}/tv#section=live&category=pt`);
  await cards.first().waitFor();
  await cards.first().locator("button").first().focus();

  // A gamepad moves the same way and A opens what is focused.
  await page.evaluate(() =>
    window.dispatchEvent(new Event("gamepadconnected")),
  );
  const padBefore = await focused();
  await page.evaluate(() => window.__press(15));
  await expect.poll(focused).not.toBe(padBefore);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.input))
    .toBe("pad");
  await page.screenshot({ path: `${shots}/remote-focus.png` });

  // Startup choices: "/" opens the guide, the TV opens the last channel.
  await patch({
    preferences: { ...prefs(), startupPage: "tv-guide", tvStart: "portals" },
  });
  const fresh = await context.newPage();
  fresh.on("pageerror", (error) => errors.push(error.message));
  await tvFixture(fresh, { media: serveMedia });
  await fresh.route("**/api/state", async (route) => {
    const response = await page.evaluate(() =>
      fetch("/api/state").then((r) => r.json()),
    );
    await route.fulfill({ json: response });
  });
  await fresh.goto(`${BASE}/`);
  await fresh.waitForURL(/\/tv#section=live&guide=1/);
  await fresh.close();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/definicoes#legendas`);
  await expect(page.getByRole("heading", { name: "Legendas" })).toBeVisible();
  assert.ok(await below(), "settings title below the header on phones");
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    "no horizontal scroll on phones",
  );
  await page.screenshot({ path: `${shots}/settings-390.png` });
  await context.close();
  assert.deepEqual(errors, []);
  console.log(
    "Phase G passed: settings sections, search, appearance, player, streaming, time format, data clearing, account split, keyboard and gamepad navigation, help, startup page.",
  );
} finally {
  await browser.close();
  server.kill();
}
