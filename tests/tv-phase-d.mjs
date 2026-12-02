import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpeg from "ffmpeg-static";
import { tvFixture, startTVServer } from "./tv-fixture.mjs";

const shots = "/tmp/zeus-tv-phase-d";
await mkdir(shots, { recursive: true });

// A real stream, so titles opened from the catalogue can play.
const mediaDir = await mkdtemp(join(tmpdir(), "zeus-tv-phase-d-"));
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
const server = await startTVServer(5198);
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});
const errors = [];
const prefs = (page) => page.evaluate(() => window.__tvFixture.prefs);
const lastQuery = (fixture, part) =>
  fixture.requests.filter((r) => r.path.includes(part)).at(-1)?.query ?? "";
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    reducedMotion: "reduce",
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.install();
  const fixture = await tvFixture(page, { media: serveMedia });
  // Exposes the TV context so the test can seed watch progress.
  await page.route("**/src/features/tv/hooks/state.tsx*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      body: (await response.text()).replace(
        "return value;",
        "window.__tvFixture = value; return value;",
      ),
    });
  });
  await page.goto("http://127.0.0.1:5198/tv#section=movie");

  // Discover: a rotating highlight that pauses under the pointer.
  const heroTitle = page.locator(".tv-bento h1");
  await expect(heroTitle).toHaveText("Filme 0");
  await expect(page.getByText("DESTAQUE · TENDÊNCIAS DA SEMANA")).toBeVisible();
  await expect(page.getByText("Destaque 1 desta semana.")).toBeVisible();
  await page.mouse.move(5, 950);
  await page.clock.fastForward(9100);
  await expect(heroTitle).toHaveText("Filme 1");
  await page.getByRole("button", { name: "Destaque 3: Filme 2" }).click();
  await expect(heroTitle).toHaveText("Filme 2");
  await page.locator(".tv-discover-hero").hover();
  await page.clock.fastForward(20000);
  await expect(heroTitle).toHaveText("Filme 2");
  for (const row of [
    "Tendências da semana",
    "Adicionados recentemente",
    "Drama",
  ])
    await expect(
      page.getByRole("heading", { name: new RegExp(`^${row}`) }),
    ).toBeVisible();
  await expect(
    page.locator(".tv-poster").filter({ hasText: "Filme 0" }).first(),
  ).toContainText("PT");
  await page.screenshot({ path: `${shots}/discover.png` });

  // Rows can be switched off and the choice is kept for the member.
  await page.getByRole("button", { name: "⚙ Personalizar" }).click();
  await page.screenshot({ path: `${shots}/discover-rows.png` });
  await page.getByRole("switch", { name: "Tendências (TMDB)" }).click();
  await expect
    .poll(async () => (await prefs(page)).discoverRows)
    .toEqual(["hero", "continue", "recent", "genres"]);
  await expect(
    page.getByRole("heading", { name: /^Tendências da semana/ }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".tv-row-settings-panel")).toHaveCount(0);

  // A folder sorts, filters and searches on the server.
  await page.getByRole("button", { name: "Portugal 49" }).click();
  await expect(page.getByRole("heading", { name: "Portugal" })).toBeVisible();
  await page.getByLabel("Ordenar").selectOption("rating");
  await expect.poll(async () => (await prefs(page)).vodSort).toBe("rating");
  await expect
    .poll(() => lastQuery(fixture, "/movie/categories/"))
    .toContain("sort=rating");
  await page.getByRole("button", { name: "Por ver", exact: true }).click();
  await expect
    .poll(() => lastQuery(fixture, "/movie/categories/"))
    .toContain("unwatched=1");
  await page.getByLabel("Procurar em Portugal").fill("Filme 1");
  await page.clock.fastForward(300);
  await expect
    .poll(() => lastQuery(fixture, "/movie/categories/"))
    .toContain("q=Filme+1");
  await page.screenshot({ path: `${shots}/folder.png` });
  await page.reload();
  await expect(page.getByLabel("Ordenar")).toHaveValue("rating");

  // History: newest first, remove one title, then clear everything.
  await page.evaluate(() =>
    window.__tvFixture.updatePrefs((p) => ({
      ...p,
      progress: {
        ...p.progress,
        "movie:3": { position: 40, duration: 120, updatedAt: Date.now() - 1 },
        "series:2:e1": { position: 30, duration: 120, updatedAt: Date.now() },
      },
    })),
  );
  await page.getByRole("button", { name: "Histórico", exact: true }).click();
  const cards = page.locator(".tv-history-card strong");
  await expect(cards).toHaveText(["Série 2", "Filme 3"]);
  await page.screenshot({ path: `${shots}/history.png` });
  await page
    .getByRole("button", { name: "Remover Filme 3 do histórico" })
    .click();
  await expect(cards).toHaveText(["Série 2"]);
  await expect
    .poll(async () => "movie:3" in (await prefs(page)).progress)
    .toBe(false);
  await page.getByRole("button", { name: "Limpar tudo", exact: true }).click();
  await page
    .getByRole("button", { name: "Apagar todo o histórico", exact: true })
    .click();
  await expect(
    page.getByText("Ainda não viste nada nesta lista."),
  ).toBeVisible();
  await expect
    .poll(async () => Object.keys((await prefs(page)).progress).length)
    .toBe(0);

  // Movie detail enriched by TMDB, with versions and a manual match.
  await page.goto(
    "http://127.0.0.1:5198/tv#section=movie&category=pt&detail=0",
  );
  await expect(page.getByText(/★ TMDB 7,8/)).toBeVisible();
  await expect(page.getByText("M/14", { exact: true })).toBeVisible();
  await expect(page.getByText("Ana Moreira")).toBeVisible();
  await expect(page.getByRole("link", { name: "▶ Trailer" })).toHaveAttribute(
    "href",
    "https://www.youtube.com/watch?v=abcdefgh",
  );
  await expect(
    page.getByRole("heading", { name: "Mais como este na tua lista" }),
  ).toBeVisible();
  await page.screenshot({ path: `${shots}/movie-detail.png` });
  await page.getByRole("button", { name: "Mudar", exact: true }).click();
  const match = page.getByRole("dialog", { name: "Escolher o título certo" });
  await match.getByLabel("Procurar no TMDB").fill("Clube");
  await page.clock.fastForward(400);
  await match
    .getByRole("button", { name: /Clube de Combate \(1999\)/ })
    .click();
  await expect
    .poll(async () => (await prefs(page)).tmdbMatch?.["movie:0"])
    .toBe(550);
  await expect(page.getByText(/Escolhida por ti/)).toBeVisible();
  await page
    .getByRole("button", { name: "Não mostrar informação extra" })
    .click();
  await expect(page.getByText(/Informação extra desligada/)).toBeVisible();
  await expect(page.getByText("Ana Moreira")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Mostrar informação do TMDB" })
    .click();
  await expect(page.getByText("Ana Moreira")).toBeVisible();
  await page.getByRole("button", { name: "🌐 2 versões" }).click();
  const versions = page.getByRole("dialog", { name: "Escolher a versão" });
  await page.screenshot({ path: `${shots}/versions.png` });
  await versions.getByRole("button", { name: /EN \| Filme 7/ }).click();
  await expect.poll(async () => (await prefs(page)).versionLanguage).toBe("EN");
  await expect.poll(() => fixture.starts.at(-1)?.id).toBe("7");
  await page.getByRole("button", { name: "Fechar", exact: true }).click();

  // Series: the next episode follows the last one finished.
  await page.evaluate(() =>
    window.__tvFixture.updatePrefs((p) => ({
      ...p,
      progress: {
        "series:0:e0": { position: 118, duration: 120, updatedAt: Date.now() },
      },
    })),
  );
  await page.goto(
    "http://127.0.0.1:5198/tv#section=series&category=pt&detail=0",
  );
  await expect(page.locator(".tv-detail-aside .tv-primary")).toHaveText(
    "▶ Próximo · T1 · E2",
  );
  await expect(page.getByText(/Novo episódio .* T2 E4/)).toBeVisible();
  await expect(page.locator(".tv-episode.is-next")).toContainText("2 · ");
  await page.screenshot({ path: `${shots}/series-detail.png` });
  await page.locator(".tv-detail-aside .tv-primary").click();
  await expect.poll(() => fixture.starts.at(-1)?.episodeId).toBe("e1");
  await page.getByRole("button", { name: "Fechar", exact: true }).click();

  // Phones keep the page inside the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("http://127.0.0.1:5198/tv#section=movie");
  await expect(heroTitle).toHaveText("Filme 0");
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    "no horizontal scroll on phones",
  );
  await page.screenshot({ path: `${shots}/discover-390.png` });
  await page.close();
  assert.deepEqual(errors, []);
  console.log(
    "TV phase D passed: rotating discover, row settings, folder sort/filter/search, history, TMDB detail, manual match, versions, next episode, phone layout.",
  );
} finally {
  await browser.close();
  server.kill();
}
