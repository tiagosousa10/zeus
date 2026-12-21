import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import ffmpeg from "ffmpeg-static";
import { tvFixture, settleTV, startTVServer } from "./tv-fixture.mjs";
const directory = process.env.TV_SCREENSHOTS || "/tmp/zeus-tv-browser";
await mkdir(directory, { recursive: true });
const mediaDir = await mkdtemp(join(tmpdir(), "zeus-tv-media-"));
const base = [
  "-hide_banner",
  "-loglevel",
  "error",
  "-y",
  "-f",
  "lavfi",
  "-i",
  "testsrc=size=320x180:rate=10",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:sample_rate=44100",
  "-t",
  "12",
  "-c:v",
  "libx264",
  "-preset",
  "ultrafast",
  "-pix_fmt",
  "yuv420p",
  "-g",
  "10",
  "-c:a",
  "aac",
];
let browser, server;
try {
  execFileSync(ffmpeg, [
    ...base,
    "-movflags",
    "+faststart",
    join(mediaDir, "file.mp4"),
  ]);
  execFileSync(ffmpeg, [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    join(mediaDir, "file.mp4"),
    "-c",
    "copy",
    "-f",
    "mpegts",
    join(mediaDir, "stream.ts"),
  ]);
  execFileSync(ffmpeg, [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    join(mediaDir, "file.mp4"),
    "-c",
    "copy",
    "-hls_time",
    "2",
    "-hls_list_size",
    "0",
    join(mediaDir, "index.m3u8"),
  ]);
  // Same fragmented-MP4 output contract as the API's ffmpeg remux (local source).
  execFileSync(ffmpeg, [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    join(mediaDir, "stream.ts"),
    "-c",
    "copy",
    "-bsf:a",
    "aac_adtstoasc",
    "-movflags",
    "frag_keyframe+empty_moov+default_base_moof",
    "-f",
    "mp4",
    join(mediaDir, "remux"),
  ]);
  server = await startTVServer(5187);
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    timezoneId: "Europe/Lisbon",
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    window.__rejections = [];
    addEventListener("unhandledrejection", (e) =>
      window.__rejections.push(String(e.reason)),
    );
  });
  const fixture = await tvFixture(page, {
    largeSearch: true,
    media: async (route) => {
      const name = new URL(route.request().url()).pathname.split("/").at(-1);
      let bytes = await readFile(join(mediaDir, name));
      const range = route
        .request()
        .headers()
        .range?.match(/bytes=(\d+)-(\d*)/);
      let headers = {
        "content-type": name.endsWith(".m3u8")
          ? "application/vnd.apple.mpegurl"
          : name.endsWith(".ts")
            ? "video/mp2t"
            : "video/mp4",
        "access-control-allow-origin": "*",
        "accept-ranges": "bytes",
      };
      if (range) {
        const start = +range[1],
          end = range[2]
            ? Math.min(+range[2], bytes.length - 1)
            : bytes.length - 1;
        headers["content-range"] = `bytes ${start}-${end}/${bytes.length}`;
        bytes = bytes.subarray(start, end + 1);
      }
      return route
        .fulfill({ status: range ? 206 : 200, headers, body: bytes })
        .catch(() => {});
    },
  });
  // Test adapter exposes only the existing context to exercise difficult lifecycle cases.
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
  const goto = async (hash) => {
    await page.goto("http://127.0.0.1:5187/tv" + hash);
    await page.reload();
    await page.locator(".tv-app").waitFor();
    await settleTV(page);
  };
  const accountMenu = page.getByRole("button", { name: /^Menu da conta/ });
  const openTVSettings = async () => {
    await accountMenu.click();
    await page.getByRole("menuitem", { name: "Configuração da TV" }).click();
    await page.getByRole("dialog", { name: "Configuração da TV" }).waitFor();
  };
  const noOverflow = async (label) =>
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      page.viewportSize().width,
      label + " overflow",
    );
  const modalBoundaryTrap = async () => {
    const dialog = page.getByRole("dialog");
    const focusable = dialog
      .locator(
        'button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]',
      )
      .filter({ visible: true });
    const first = focusable.first(),
      last = focusable.last();
    await last.focus();
    await page.keyboard.press("Tab");
    assert.ok(
      await first.evaluate((e) => e === document.activeElement),
      "Tab at last wraps to first",
    );
    await first.focus();
    await page.keyboard.press("Shift+Tab");
    assert.ok(
      await last.evaluate((e) => e === document.activeElement),
      "Shift+Tab at first wraps to last",
    );
  };
  const shots = [
    ["portal", ""],
    ["live-category", "#section=live&category=pt"],
    ["series", "#section=series"],
    ["series-detail", "#section=series&category=pt&detail=0"],
    ["movies", "#section=movie"],
    ["movie-detail", "#section=movie&category=pt&detail=0"],
    ["guide", "#section=live&guide=1"],
  ];
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [name, hash] of shots) {
      console.log("Screen", name, width);
      await goto(hash);
      if (name.includes("detail"))
        await page
          .getByRole("heading", {
            name: name === "series-detail" ? "Série 0" : "Filme 0",
            exact: true,
          })
          .waitFor();
      if (name === "live-category")
        await page
          .getByRole("heading", { name: "Portugal", exact: true })
          .waitFor();
      if (name === "guide")
        await page
          .getByRole("heading", { name: "Guia", exact: true })
          .waitFor();
      if (name === "portal")
        await page.locator(".tv-workspace-portals button").first().waitFor();
      if (name === "series" || name === "movies") {
        await page.locator(".tv-bento").waitFor();
        assert.ok((await page.locator(".tv-poster").count()) > 0);
      }
      if (name === "guide")
        await page.locator(".tv-guide-row").first().waitFor();
      await settleTV(page);
      assert.equal(
        await page
          .locator(".tv-main")
          .getByRole("combobox", { name: /Lista IPTV/ })
          .count(),
        0,
        `${name}: list selection belongs in settings`,
      );
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
        `${name} overflow`,
      );
      await page.screenshot({ path: `${directory}/${name}-${width}.png` });
      if (
        width === 375 &&
        ["series", "series-detail", "movies", "movie-detail"].includes(name)
      ) {
        await page.evaluate(() =>
          window.scrollTo(0, document.documentElement.scrollHeight),
        );
        await settleTV(page);
        await page.screenshot({
          path: `${directory}/${name}-scroll-${width}.png`,
        });
      }
    }
    await goto("");
    await openTVSettings();
    await noOverflow("TV settings");
    await modalBoundaryTrap();
    await page.screenshot({ path: `${directory}/settings-${width}.png` });
    await page.keyboard.press("Escape");
    assert.ok(
      await accountMenu.evaluate((e) => e === document.activeElement),
      "settings Esc restores the visible account menu button",
    );
    for (const listId of ["other", "fixture"]) {
      await openTVSettings();
      await page
        .getByRole("combobox", { name: "Lista IPTV ativa" })
        .selectOption(listId);
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await page.waitForFunction(
        (id) => window.__tvFixture.listId === id,
        listId,
      );
    }
    const foldersOpener = page.getByRole("button", {
      name: "Gerir pastas",
      exact: true,
    });
    await foldersOpener.focus();
    await foldersOpener.click();
    await page
      .getByRole("heading", { name: "Gerir pastas", exact: true })
      .waitFor();
    await settleTV(page);
    await noOverflow("folders");
    await modalBoundaryTrap();
    await page.screenshot({ path: `${directory}/folders-${width}.png` });
    await page.keyboard.press("Escape");
    assert.ok(
      await foldersOpener.evaluate((e) => e === document.activeElement),
      "folder Esc restores opener",
    );
    const searchOpener = page.locator(".tv-header-tools button").first();
    await searchOpener.focus();
    await page.evaluate(() => window.__tvFixture.openSearch());
    await page
      .getByRole("combobox", { name: "Procurar canais, séries e filmes" })
      .waitFor();
    await settleTV(page);
    await page.locator(".tv-result").first().waitFor();
    assert.equal(await page.locator(".tv-result").count(), 90);
    await noOverflow("search");
    await modalBoundaryTrap();
    await page
      .getByRole("heading", { name: "Procurar na TV", exact: true })
      .waitFor();
    await page.screenshot({ path: `${directory}/search-${width}.png` });
    await page
      .getByRole("combobox", { name: "Procurar canais, séries e filmes" })
      .fill("49999");
    await page
      .locator(".tv-result")
      .filter({ hasText: "Canal 49999" })
      .waitFor();
    assert.equal(await page.locator(".tv-result").count(), 1);
    await page.keyboard.press("Escape");
    assert.ok(
      await searchOpener.evaluate((e) => e === document.activeElement),
      "search Esc restores opener",
    );
    await page.evaluate(() =>
      window.__tvFixture.play({
        section: "live",
        id: "0",
        title: "Canal 0",
        categoryId: "pt",
      }),
    );
    await page.waitForFunction(
      () => document.querySelector("video")?.videoWidth === 320,
    );
    await settleTV(page);
    const viewport = page.viewportSize();
    for (const selector of [".tv-player", ".tv-player video"])
      assert.deepEqual(
        await page.locator(selector).boundingBox(),
        { x: 0, y: 0, ...viewport },
        `${selector} decoded playback fills the viewport`,
      );
    const scrollPosition = await page.evaluate(() => ({
      x: scrollX,
      y: scrollY,
    }));
    await page.mouse.move(width - 5, 200);
    await page.mouse.wheel(0, 500);
    await page.waitForTimeout(150);
    assert.deepEqual(
      await page.evaluate(() => ({ x: scrollX, y: scrollY })),
      scrollPosition,
      "decoded playback keeps the underlying page still",
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.clientWidth),
      width,
      "no document scrollbar strip beside decoded playback",
    );
    await page.screenshot({ path: `${directory}/player-${width}.png` });
    assert.equal(
      await page.locator(".zp-badge--live").count(),
      1,
      "live indicator",
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
    await page.getByRole("button", { name: "Fechar", exact: true }).click();
  }
  console.log("Integration list change");
  // Changing lists while the old category request is in flight cannot leak old rows.
  const pendingCategory = fixture.holdNextCategory();
  await page.goto("http://127.0.0.1:5187/tv?race=1#section=live&category=pt");
  await pendingCategory.started;
  await openTVSettings();
  await page
    .getByRole("combobox", { name: "Lista IPTV ativa" })
    .selectOption("other");
  await page
    .locator(".tv-workspace-portals button")
    .filter({ hasText: "Portugal" })
    .click();
  await page
    .locator(".tv-channel")
    .filter({ hasText: "Viagem Canal 0" })
    .waitFor();
  pendingCategory.release();
  await settleTV(page);
  assert.equal(
    await page
      .locator(".tv-channel")
      .filter({ hasText: /^Canal 0/ })
      .count(),
    0,
  );
  fixture.setDelay(0);
  await openTVSettings();
  await page
    .getByRole("combobox", { name: "Lista IPTV ativa" })
    .selectOption("fixture");
  await page
    .locator(".tv-workspace-portals button")
    .filter({ hasText: "Portugal" })
    .click();
  await page.locator(".tv-channel").first().waitFor();
  console.log("Integration favorites");
  const star = page.locator(".tv-favorite").first();
  await star.click();
  await page.waitForFunction(
    () => window.__tvFixture.prefs.favorites.live.length === 1,
  );
  await page.evaluate(() => window.__tvFixture.openSearch());
  const search = page.getByRole("combobox", {
    name: "Procurar canais, séries e filmes",
  });
  await search.waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "Só Portugal", exact: true })
      .getAttribute("aria-pressed"),
    "false",
    "global search clears folder scope",
  );
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: "⌕ Procurar em Portugal", exact: true })
    .click();
  await search.waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "Só Portugal", exact: true })
      .getAttribute("aria-pressed"),
    "true",
  );
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.__tvFixture.openSearch());
  await search.waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "Só Portugal", exact: true })
      .getAttribute("aria-pressed"),
    "false",
  );
  const countSearch = fixture.requests.filter((r) =>
    r.path.endsWith("/search-index"),
  ).length;
  await page.keyboard.press("Escape");
  await star.click();
  await page.evaluate(() => window.__tvFixture.openSearch());
  await search.waitFor();
  assert.equal(
    fixture.requests.filter((r) => r.path.endsWith("/search-index")).length,
    countSearch,
    "favorite preserves compact index cache",
  );
  await search.focus();
  await page.keyboard.press("ArrowDown");
  await page
    .locator('.tv-result[aria-current="true"]')
    .filter({ hasText: "Canal 00001" })
    .waitFor();
  await page.keyboard.press("ArrowUp");
  await page
    .locator('.tv-result[aria-current="true"]')
    .filter({ hasText: "Canal 00000" })
    .waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__tvFixture.target?.id === "1");
  await page.waitForFunction(
    () => document.querySelector("video")?.videoWidth === 320,
  );
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "⚙ Pastas", exact: true }).click();
  await page
    .getByRole("switch", { name: "Mostrar Portugal", exact: true })
    .click();
  await page.waitForFunction(() =>
    window.__tvFixture.prefs.hidden.live.includes("pt"),
  );
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.__tvFixture.openSearch());
  await search.waitFor();
  await search.fill("Canal"); // Other visible sections must remain searchable.
  await page.waitForFunction(
    () => document.querySelectorAll(".tv-result").length === 0,
  );
  assert.equal(
    fixture.requests.filter((r) => r.path.endsWith("/search-index")).length,
    countSearch + 1,
    "visibility renews compact index",
  );
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.__tvFixture.openFolders());
  await page
    .getByRole("switch", { name: "Mostrar Portugal", exact: true })
    .click();
  await page.keyboard.press("Escape");
  console.log("Integration cached hidden surfaces");
  await page.evaluate(async () =>
    window.__tvFixture.updatePrefs((p) => ({
      ...p,
      favorites: { ...p.favorites, live: ["0"], movie: ["0"] },
      progress: {
        ...p.progress,
        "movie:0": { position: 30, duration: 120, updatedAt: Date.now() },
      },
    })),
  );
  // Warm the actual visible favourite category and movie hero/continue caches.
  await page.getByRole("button", { name: "★ Favoritos", exact: true }).click();
  await page.locator(".tv-channel").first().waitFor();
  assert.equal(await page.locator(".tv-channel").count(), 1);
  await page.evaluate(() => window.__tvFixture.navigate({ section: "movie" }));
  await page.locator(".tv-bento h1").filter({ hasText: "Filme 0" }).waitFor();
  await page
    .getByRole("progressbar", { name: "Progresso de Filme 0", exact: true })
    .waitFor();
  await page.getByRole("button", { name: "Gerir pastas", exact: true }).click();
  await page
    .getByRole("switch", { name: "Mostrar Portugal", exact: true })
    .click();
  await page.waitForFunction(() =>
    window.__tvFixture.prefs.hidden.movie.includes("pt"),
  );
  await page.keyboard.press("Escape");
  await page
    .getByRole("heading", { name: "Sem filmes disponíveis", exact: true })
    .waitFor();
  assert.equal(
    await page.locator(".tv-bento,.tv-continue-row,.tv-poster").count(),
    0,
    "hide clears cached movie hero, continue and posters",
  );
  await page.evaluate(() =>
    window.__tvFixture.navigate({ section: "live", categoryId: "pt" }),
  );
  await page.locator(".tv-channel").first().waitFor();
  await page.getByRole("button", { name: "⚙ Pastas", exact: true }).click();
  await page
    .getByRole("switch", { name: "Mostrar Portugal", exact: true })
    .click();
  await page.waitForFunction(() =>
    window.__tvFixture.prefs.hidden.live.includes("pt"),
  );
  await page.keyboard.press("Escape");
  await page
    .getByRole("heading", { name: "Sem pastas visíveis", exact: true })
    .waitFor();
  assert.equal(
    await page.locator(".tv-channel,.tv-portal").count(),
    0,
    "hide removes cached favourites/category cards",
  );
  // Revisit both affected views without reload: cached data must stay hidden.
  for (const view of [
    { section: "movie" },
    { section: "live", categoryId: "pt" },
    { section: "movie", categoryId: "pt" },
  ]) {
    await page.evaluate((v) => window.__tvFixture.navigate(v), view);
    await page
      .getByRole("heading", {
        name:
          view.section === "movie"
            ? "Sem filmes disponíveis"
            : "Sem pastas visíveis",
        exact: true,
      })
      .waitFor();
    assert.equal(
      await page
        .locator(
          ".tv-bento,.tv-editorial,.tv-top10,.tv-continue-row,.tv-poster,.tv-channel,.tv-portal",
        )
        .count(),
      0,
      "reopen cannot resurrect hidden cached content",
    );
  }
  assert.deepEqual(
    fixture.getState().tv.fixture.favorites.live,
    ["0"],
    "hide retains preference but removes content",
  );
  assert.equal(fixture.getState().tv.fixture.progress["movie:0"].position, 30);
  // Restore through folder UI and prove retained favourites/progress reappear.
  await page.getByRole("button", { name: "Gerir pastas", exact: true }).click();
  for (const section of ["Filmes", "Ao vivo"]) {
    await page
      .getByRole("dialog")
      .getByRole("button", { name: section, exact: true })
      .click();
    await page
      .getByRole("switch", { name: "Mostrar Portugal", exact: true })
      .click();
  }
  await page.keyboard.press("Escape");
  // The folder shows the restored titles; Discover shows the highlight and progress.
  await page.locator(".tv-poster").filter({ hasText: "Filme 0" }).waitFor();
  await page.evaluate(() => window.__tvFixture.navigate({ section: "movie" }));
  await page.locator(".tv-bento h1").filter({ hasText: "Filme 0" }).waitFor();
  await page
    .getByRole("progressbar", { name: "Progresso de Filme 0", exact: true })
    .waitFor();
  await goto("#section=series&category=pt&detail=0");
  await page.locator(".tv-detail-aside .tv-primary").click();
  await page.waitForFunction(
    () => window.__tvFixture.target?.episodeId === "e0",
  );
  await page.waitForFunction(
    () => document.querySelector("video")?.videoWidth === 320,
  );
  await page.getByRole("button", { name: "Fechar", exact: true }).click();
  console.log("Integration guide retry");
  await page.evaluate(async () => {
    await Promise.all([
      window.__tvFixture.updatePrefs((p) => ({
        ...p,
        favorites: { ...p.favorites, movie: ["0"] },
      })),
      window.__tvFixture.updatePrefs((p) => ({
        ...p,
        progress: {
          ...p.progress,
          "movie:serial": {
            position: 17,
            duration: 120,
            updatedAt: Date.now(),
          },
        },
      })),
    ]);
  });
  assert.deepEqual(fixture.getState().tv.fixture.favorites.movie, ["0"]);
  assert.equal(
    fixture.getState().tv.fixture.progress["movie:serial"].position,
    17,
  );
  fixture.setGuideError(true);
  await goto("#section=live&guide=1");
  await page
    .getByRole("heading", { name: "Não foi possível carregar o guia" })
    .waitFor();
  fixture.setGuideError(false);
  await page
    .getByRole("button", { name: "Tentar de novo", exact: true })
    .click();
  await page.locator(".tv-guide-row").first().waitFor();
  assert.equal(await page.locator(".tv-guide-row").count(), 40);
  await page.setViewportSize({ width: 1440, height: 900 });
  await settleTV(page);
  assert.ok(
    await page
      .locator(".tv-guide-timeline strong")
      .first()
      .evaluate((e) => {
        const a = e.getBoundingClientRect(),
          b = e.parentElement.getBoundingClientRect();
        return a.height > 0 && a.bottom <= b.bottom && a.top >= b.top;
      }),
    "programme title fits its card",
  );
  await page
    .locator(".tv-guide-timeline button")
    .filter({ hasText: "Amanhã" })
    .first()
    .click();
  // A first click selects the programme into the info panel.
  await page
    .getByRole("region", { name: "Programa seleccionado" })
    .getByRole("heading", { name: "Amanhã" })
    .waitFor();
  await page.getByRole("button", { name: "Agora", exact: true }).click();
  assert.equal(
    new URLSearchParams(
      fixture.requests.find((r) => r.path.endsWith("/epg/grid")).query,
    ).get("timezone"),
    "Europe/Lisbon",
  );
  // Programme navigation uses interval overlap vertically, with unequal row durations.
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 900 });
    const lane = width === 375 ? ".tv-guide-mobile" : ".tv-guide-timeline";
    const first = page.locator(`.tv-guide-row ${lane} button`).first();
    await first.focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(
      await page.evaluate(
        () => document.activeElement.querySelector("strong").textContent,
      ),
      "Amanhã",
    );
    await page.keyboard.press("ArrowDown");
    assert.equal(
      await page.evaluate(
        () => document.activeElement.querySelector("strong").textContent,
      ),
      "Telejornal",
      "vertical navigation selects overlapping long programme",
    );
    assert.equal(
      await page.evaluate(() =>
        [...document.querySelectorAll(".tv-guide-row")].indexOf(
          document.activeElement.closest(".tv-guide-row"),
        ),
      ),
      1,
    );
    await page.keyboard.press("ArrowDown");
    assert.equal(
      await page.evaluate(
        () => document.activeElement.querySelector("strong").textContent,
      ),
      "Amanhã",
      "vertical time anchor survives a longer intervening programme",
    );
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    assert.equal(
      await page.evaluate(
        () => document.activeElement.querySelector("strong").textContent,
      ),
      "Amanhã",
    );
    await page.keyboard.press("ArrowLeft");
    assert.equal(
      await page.evaluate(
        () => document.activeElement.querySelector("strong").textContent,
      ),
      "Telejornal",
    );
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    const panel = page.getByRole("region", { name: "Programa seleccionado" });
    await panel.waitFor();
    await page.evaluate(() => window.__tvFixture.openSearch());
    await page
      .getByRole("combobox", { name: "Procurar canais, séries e filmes" })
      .waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.getByRole("dialog").count(), 0);
    await panel.waitFor();
    await panel.getByText("Fechar", { exact: true }).click();
    await panel.waitFor({ state: "detached" });
    await page.evaluate(() => {
      document.body.style.overflow = "auto";
      document.documentElement.style.setProperty(
        "overflow-y",
        "scroll",
        "important",
      );
    });
    await first.focus();
    // First Enter selects the on-air programme, the second one plays it.
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    if (
      (await page
        .getByRole("button", { name: "Controlos do leitor" })
        .getAttribute("aria-expanded")) === "false"
    )
      await page.getByRole("button", { name: "Controlos do leitor" }).click();
    await page
      .locator(".zp-title")
      .getByText(/Guia exclusivo do canal/)
      .waitFor();
    const playerButton = page.getByRole("button", {
      name: "Mais",
      exact: true,
    });
    await playerButton.focus();
    await page.evaluate(() => window.__tvFixture.openSearch());
    await page
      .getByRole("combobox", { name: "Procurar canais, séries e filmes" })
      .waitFor();
    // A button in search must not cause the underlying player to change channels.
    await page.getByRole("dialog").last().getByRole("button").first().focus();
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.evaluate(() => window.__tvFixture.target.id), "0");
    await page.keyboard.press("Escape");
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.ok(await playerButton.evaluate((e) => e === document.activeElement));
    assert.equal(
      await page.evaluate(() => document.body.style.overflow),
      "hidden",
    );
    assert.equal(
      await page.evaluate(
        () => getComputedStyle(document.documentElement).overflowY,
      ),
      "hidden",
      "closing a stacked dialog keeps the document locked for playback",
    );
    await playerButton.click();
    await page
      .getByRole("button", { name: "Guia do canal", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByText("Programa curto do fornecedor")
      .waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.getByRole("dialog").count(), 0);
    // Escape on the player moves it to the mini player and releases the page.
    await page.keyboard.press("Escape");
    await expect(page.locator(".zp--mini")).toBeVisible();
    assert.equal(
      await page.evaluate(() => document.body.style.overflow),
      "auto",
    );
    assert.deepEqual(
      await page.evaluate(() => ({
        value: document.documentElement.style.getPropertyValue("overflow-y"),
        priority:
          document.documentElement.style.getPropertyPriority("overflow-y"),
      })),
      { value: "scroll", priority: "important" },
      "last modal restores the original html scroll axis and priority",
    );
    await page.evaluate(() =>
      document.documentElement.style.removeProperty("overflow-y"),
    );
    assert.ok(await first.evaluate((e) => e === document.activeElement));
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  // Selected-channel requests are bounded, cancel on channel changes, and expose no-guide/retry.
  const guideGate = fixture.holdNextChannelGuide();
  const cancelledGuide = page.waitForEvent("requestfailed", (r) =>
    r.url().includes("/epg/channel/pending-guide"),
  );
  await page.evaluate(() =>
    window.__tvFixture.play({
      section: "live",
      id: "pending-guide",
      title: "Pendente",
      categoryId: "pt",
    }),
  );
  await guideGate.started;
  await page.evaluate(() =>
    window.__tvFixture.play({
      section: "live",
      id: "empty",
      title: "Vazio",
      categoryId: "pt",
    }),
  );
  await cancelledGuide;
  guideGate.release();
  await page
    .locator(".zp-title")
    .getByText(/Sem guia/)
    .waitFor();
  await page.getByRole("button", { name: "Mais", exact: true }).click();
  await page
    .getByRole("button", { name: "Guia do canal", exact: true })
    .click();
  await page
    .getByText("Sem programação disponível.", { exact: true })
    .waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  fixture.setGuideError(true);
  await page.evaluate(() =>
    window.__tvFixture.play({
      section: "live",
      id: "guide-retry",
      title: "Guia retry",
      categoryId: "pt",
    }),
  );
  await page.getByRole("button", { name: "Mais", exact: true }).click();
  await page
    .getByRole("button", { name: "Guia do canal", exact: true })
    .click();
  await page
    .getByText("Não foi possível carregar o guia.", { exact: true })
    .waitFor();
  fixture.setGuideError(false);
  await page
    .getByRole("button", { name: "Tentar de novo", exact: true })
    .click();
  await page
    .getByText("Programa curto do fornecedor", { exact: true })
    .waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  assert.ok(
    fixture.requests
      .filter((r) => r.path.includes("/epg/channel/"))
      .every((r) => {
        const q = new URLSearchParams(r.query);
        return +q.get("to") - +q.get("from") === 86400000;
      }),
  );
  // Public list editor never hydrates stored secrets; blank replacements preserve them.
  await openTVSettings();
  await page
    .getByRole("button", { name: "Editar", exact: true })
    .first()
    .click();
  for (const name of ["url", "username", "password", "epgUrl"])
    assert.equal(await page.locator(`[name="${name}"]`).inputValue(), "");
  await page.locator('[name="name"]').fill("Casa editada");
  const patchesBeforeRefresh = fixture.patches.length;
  let releaseRefresh;
  const refreshGate = new Promise((resolve) => (releaseRefresh = resolve));
  await page.route(
    "**/api/iptv/lists/fixture/refresh",
    async (route) => {
      await refreshGate;
      await route.fallback();
    },
    { times: 1 },
  );
  await page
    .getByRole("button", { name: "Atualizar lista", exact: true })
    .click();
  await page
    .getByRole("status")
    .filter({ hasText: "A atualizar a lista…" })
    .waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "A atualizar…", exact: true })
      .isDisabled(),
    true,
  );
  releaseRefresh();
  await page
    .getByRole("status")
    .filter({ hasText: "Lista «Casa» atualizada." })
    .waitFor();
  assert.equal(
    await page.locator('[name="name"]').inputValue(),
    "Casa editada",
  );
  assert.equal(
    fixture.patches.length,
    patchesBeforeRefresh,
    "refresh does not save pending edits",
  );
  assert.ok(
    fixture.requests.some(
      (r) =>
        r.path === "/api/iptv/lists/fixture/refresh" && r.method === "POST",
    ),
  );
  await page.route(
    "**/api/iptv/lists/fixture/refresh",
    (route) =>
      route.fulfill({
        status: 502,
        json: { error: "Não foi possível atualizar a lista." },
      }),
    { times: 1 },
  );
  await page
    .getByRole("button", { name: "Atualizar lista", exact: true })
    .click();
  await page
    .getByRole("alert")
    .filter({ hasText: "Não foi possível atualizar a lista." })
    .waitFor();
  await page
    .getByRole("button", { name: "Atualizar lista", exact: true })
    .click();
  await page
    .getByRole("status")
    .filter({ hasText: "Lista «Casa» atualizada." })
    .waitFor();
  assert.equal(await page.getByRole("alert").count(), 0);

  await page
    .getByRole("button", { name: "Guardar lista", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Casa editada", exact: true })
    .waitFor();
  assert.equal(fixture.getState().iptv[0].password, "fixture-only");
  const refreshBefore = fixture.requests.filter((r) =>
    r.path.endsWith("/refresh"),
  ).length;
  await page
    .getByRole("button", { name: "Editar", exact: true })
    .first()
    .click();
  await page.locator('[name="password"]').fill("replacement-browser-secret");
  await page
    .getByRole("button", { name: "Guardar lista", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Casa editada", exact: true })
    .waitFor();
  assert.equal(
    fixture.getState().iptv[0].password,
    "replacement-browser-secret",
  );
  assert.ok(
    fixture.requests.filter((r) => r.path.endsWith("/refresh")).length >
      refreshBefore,
  );
  await page
    .getByRole("button", { name: "Editar", exact: true })
    .first()
    .click();
  assert.equal(await page.locator('[name="password"]').inputValue(), "");
  await page.keyboard.press("Escape");
  await openTVSettings();
  await page
    .getByRole("button", { name: "＋ Adicionar lista", exact: true })
    .click();
  await page.locator(".tv-list-form select").selectOption("m3u");
  await page.locator('[name="name"]').fill("Lista CRUD");
  await page
    .locator('[name="url"]')
    .fill("https://new.example.test/list?token=new");
  await page
    .locator('[name="epgUrl"]')
    .fill("https://new.example.test/epg?token=new");
  await page
    .getByRole("button", { name: "Guardar lista", exact: true })
    .click();
  const newCard = page
    .locator(".tv-list-card")
    .filter({ hasText: "Lista CRUD" });
  await newCard.waitFor();
  await newCard.getByRole("button", { name: "Editar", exact: true }).click();
  assert.equal(await page.locator('[name="url"]').inputValue(), "");
  assert.equal(await page.locator('[name="epgUrl"]').inputValue(), "");
  await page.getByLabel("Remover guia EPG").check();
  await page
    .getByRole("button", { name: "Guardar lista", exact: true })
    .click();
  await newCard.waitFor();
  assert.equal(
    fixture.getState().iptv.find((l) => l.name === "Lista CRUD").epgUrl,
    "",
  );
  await newCard.getByRole("button", { name: "Remover", exact: true }).click();
  await newCard.waitFor({ state: "detached" });
  assert.ok(!fixture.getState().iptv.some((l) => l.name === "Lista CRUD"));
  assert.ok(
    fixture.patches
      .filter((p) => p.iptv)
      .every((p) => !JSON.stringify(p).includes("fixture-only")),
    "stored secrets are never echoed in mutations",
  );
  await page.keyboard.press("Escape");
  fixture.failNextPlay();
  await page.evaluate(() =>
    window.__tvFixture.play({
      section: "movie",
      id: "failure",
      title: "Falha",
    }),
  );
  await page
    .getByRole("button", { name: "Tentar de novo", exact: true })
    .waitFor();
  await page
    .getByRole("button", { name: "Tentar de novo", exact: true })
    .click();
  await page.waitForFunction(
    () => document.querySelector("video")?.videoWidth === 320,
  );
  await page.getByRole("button", { name: "Fechar", exact: true }).click();
  fixture.setMode("mp4");
  await page.evaluate(() =>
    window.__tvFixture.play({
      section: "movie",
      id: "slow",
      title: "Demorado",
    }),
  );
  await page.waitForFunction(() =>
    document.querySelector(".zp-title")?.textContent.includes("Demorado"),
  );
  await page.waitForTimeout(100);
  await page.evaluate(() =>
    window.__tvFixture.play({ section: "movie", id: "fast", title: "Rápido" }),
  );
  await page.waitForFunction(
    () => document.querySelector("video")?.videoWidth === 320,
  );
  await page.waitForTimeout(1600);
  assert.equal(
    await page.evaluate(() => window.__tvFixture.target.id),
    "fast",
    "cancelled start never reopens old target",
  );
  await page.getByRole("button", { name: "Fechar", exact: true }).click();
  // Electron can advertise native HLS without actually decoding the channel.
  await page.evaluate(() => {
    const original = HTMLMediaElement.prototype.canPlayType;
    HTMLMediaElement.prototype.canPlayType = function (type) {
      return type === "application/vnd.apple.mpegurl"
        ? "maybe"
        : original.call(this, type);
    };
  });
  const decoded = [];
  for (const mode of ["mp4", "hls", "mpegts", "remux"]) {
    fixture.setMode(mode);
    await page.evaluate(
      (m) => window.__tvFixture.play({ section: "movie", id: m, title: m }),
      mode,
    );
    await page.waitForFunction(
      () => document.querySelector("video")?.videoWidth === 320,
      null,
      { timeout: 30000 },
    );
    await page.locator("video").evaluate(async (v) => {
      v.muted = true;
      await v.play();
    });
    await page.waitForFunction(
      () => document.querySelector("video")?.currentTime > 0.3,
    );
    assert.equal(
      await page.locator(".zp-badge--live").count(),
      0,
      "red only live",
    );
    if (mode === "hls")
      assert.ok(
        await page
          .locator("video")
          .evaluate((v) => v.currentSrc.startsWith("blob:")),
        "HLS uses MSE despite native maybe support",
      );
    if (mode === "mp4") {
      await page.getByRole("button", { name: "Pausar", exact: true }).click();
      assert.equal(await page.locator("video").evaluate((v) => v.paused), true);
      await page.locator("video").focus();
      await page.keyboard.press("Space");
      await expect
        .poll(() => page.locator("video").evaluate((v) => v.paused))
        .toBe(false);
      await page.getByRole("button", { name: "Pausar", exact: true }).click();
      await page
        .getByRole("slider", { name: "Posição no vídeo", exact: true })
        .fill("4");
      await expect
        .poll(() =>
          page.locator("video").evaluate((v) => Math.round(v.currentTime)),
        )
        .toBe(4);
      await page
        .getByRole("button", { name: "Definições do leitor", exact: true })
        .click();
      await page.getByRole("button", { name: /^Velocidade/ }).click();
      await page.getByRole("button", { name: "1,5×", exact: true }).click();
      assert.equal(
        await page.locator("video").evaluate((v) => v.playbackRate),
        1.5,
      );
      await page.keyboard.press("Escape");
      await expect(
        page.getByRole("button", { name: "Definições do leitor", exact: true }),
      ).toBeFocused();
      await expect(page.locator(".tv-player")).toBeVisible();
    }
    decoded.push(mode);
    await page.getByRole("button", { name: "Fechar", exact: true }).click();
  }
  fixture.setMode("mp4");
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() =>
      window.__tvFixture.play({
        section: "live",
        id: "0",
        categoryId: "pt",
        title: "Canal 0",
      }),
    );
    await page.waitForFunction(
      () => document.querySelector("video")?.videoWidth === 320,
    );
    await page.locator("video").evaluate(async (v) => {
      v.loop = true;
      v.muted = true;
      await v.play();
    });
    await page.locator("video").focus();
    await page.keyboard.press("Space");
    assert.equal(
      await page.locator("video").evaluate((v) => v.paused),
      false,
      "Space cannot pause live without timeshift",
    );
    await expect(
      page.getByRole("button", { name: /^(Pausa|Reproduzir)$/ }),
    ).toHaveCount(0);
    await expect(page.getByRole("slider", { name: "Posição" })).toHaveCount(0);
    const starts = fixture.starts.length;
    await page
      .getByRole("button", { name: "Definições do leitor", exact: true })
      .click();
    await expect(page.getByRole("button", { name: /^Aspecto/ })).toBeFocused();
    await page.locator("video").focus();
    await page.waitForTimeout(3700);
    await expect(
      page.getByRole("region", { name: "Definições", exact: true }),
    ).toBeVisible();
    await page.evaluate(() =>
      window.__tvFixture.updatePrefs((p) => ({
        ...p,
        favorites: { ...p.favorites, live: ["0"] },
      })),
    );
    await page.screenshot({ path: `${directory}/player-options-${width}.png` });
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Definições do leitor", exact: true }),
    ).toBeFocused();
    await page.waitForTimeout(3700);
    await expect(
      page.getByRole("button", { name: "Definições do leitor", exact: true }),
    ).toBeVisible();
    await page.locator("video").evaluate((v) => {
      const t = v.addTextTrack("subtitles", "Português", "pt");
      t.addCue(new VTTCue(0, 12, "Legenda local"));
    });
    await page.getByRole("button", { name: "Legendas", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Desligadas", exact: true }),
    ).toBeFocused();
    await page.getByRole("button", { name: "Português", exact: true }).click();
    assert.equal(
      await page.locator("video").evaluate((v) => v.textTracks[0].mode),
      "showing",
    );
    assert.equal(
      await page.locator("video").evaluate((v) => v.controls),
      false,
    );
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Legendas", exact: true }),
    ).toBeFocused();
    await page.getByRole("button", { name: "Ecrã inteiro" }).click();
    await expect
      .poll(() => page.evaluate(() => !!document.fullscreenElement))
      .toBe(true);
    await page
      .getByRole("button", { name: "Definições do leitor", exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() =>
          document.fullscreenElement.contains(
            document.querySelector(".zp-menu"),
          ),
        ),
      )
      .toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.locator(".tv-player")).toBeVisible();
    await page.evaluate(
      () => document.fullscreenElement && document.exitFullscreen(),
    );
    assert.equal(
      fixture.starts.length,
      starts,
      "menus, focus, fullscreen and preference saves keep the session",
    );
    assert.equal(await page.locator("video").evaluate((v) => v.paused), false);
    await page.screenshot({
      path: `${directory}/player-controls-${width}.png`,
    });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await page.evaluate(() => document.activeElement.blur());
    await page.mouse.move(0, 0);
    await page.waitForTimeout(3700);
    await expect(
      page.getByRole("button", { name: "Definições do leitor", exact: true }),
    ).toBeHidden();
    await page.mouse.move(width / 2, 400);
    await expect(
      page.getByRole("button", { name: "Definições do leitor", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Fechar", exact: true }).click();
  }
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      this.autoplay = false;
      this.pause();
      return Promise.reject(
        new DOMException("Autoplay blocked", "NotAllowedError"),
      );
    };
    window.__restorePlay = () => {
      HTMLMediaElement.prototype.play = play;
    };
    window.__tvFixture.play({
      section: "live",
      id: "autoplay",
      title: "Emissão",
    });
  });
  await expect(
    page.getByRole("button", { name: "Iniciar emissão", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^(Pausa|Reproduzir)$/ }),
  ).toHaveCount(0);
  const blockedStarts = fixture.starts.length;
  await page.evaluate(() => window.__restorePlay());
  await page
    .getByRole("button", { name: "Iniciar emissão", exact: true })
    .click();
  await page.waitForFunction(
    () => document.querySelector("video")?.currentTime > 0.3,
  );
  await expect(
    page.getByRole("button", { name: "Iniciar emissão", exact: true }),
  ).toHaveCount(0);
  assert.equal(
    fixture.starts.length,
    blockedStarts,
    "autoplay recovery reuses the session",
  );
  await page.getByRole("button", { name: "Fechar", exact: true }).click();
  fixture.setMode("mp4");
  fixture.setCompatibilityAvailable(true);
  const startsBeforeCompatibility = fixture.starts.length;
  await page.evaluate(() =>
    window.__tvFixture.play({
      section: "live",
      id: "compatible",
      title: "Canal compatível",
      start: 30,
    }),
  );
  await page.waitForFunction(
    () => document.querySelector("video")?.videoWidth === 320,
  );
  const requestsBeforeFailure = fixture.requests.length;
  await page
    .locator("video")
    .evaluate((v) => v.dispatchEvent(new Event("error")));
  await page.waitForFunction(
    () => document.querySelector("video")?.videoWidth === 320,
  );
  await page.waitForFunction(
    () => document.querySelector("video")?.currentTime > 0.3,
  );
  assert.equal(
    fixture.starts.length,
    startsBeforeCompatibility + 2,
    "one compatibility fallback",
  );
  assert.equal(fixture.starts.at(-1).compatibility, true);
  const recoveryRequests = fixture.requests.slice(requestsBeforeFailure);
  assert.ok(
    recoveryRequests
      .filter((r) => r.path.endsWith("/remux"))
      .every((r) => !r.query),
    "live compatibility never seeks to a saved position",
  );
  const stopIndex = recoveryRequests.findIndex((r) => r.path.endsWith("/stop"));
  const startIndex = recoveryRequests.findIndex((r) =>
    r.path.endsWith("/play"),
  );
  assert.ok(
    stopIndex >= 0 && startIndex > stopIndex,
    "old connection closes before compatible start",
  );
  await page.getByRole("button", { name: "Fechar", exact: true }).click();
  fixture.setCompatibilityAvailable(false);
  assert.ok(fixture.stops.length >= 5);
  assert.ok(fixture.starts.every((s) => s.id));
  assert.ok(
    fixture.requests
      .filter((r) => r.path.includes("/categories/"))
      .every((r) => new URLSearchParams(r.query).get("size") !== "50000"),
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(await page.evaluate(() => window.__rejections), []);
  console.log(
    JSON.stringify({
      stackedModalPlayerAndGuide: true,
      guideArrowsDesktopMobile: true,
      selectedChannelGuide: true,
      channelGuideCancellationNoGuideRetry: true,
      publicListCRUD: true,
      playlistRefreshProgressAndRetry: true,
      secretOnlyRefresh: true,
      mockedMember: true,
      localDecoded: decoded,
      screenshots: 28,
      playerControls: true,
      nativeSubtitles: true,
      liveAutoplayRecovery: true,
      listChanges: true,
      visibilityInvalidation: true,
      cachedHiddenSurfaces: true,
      keyboardBoundaryTrapAndRestore: true,
      arrowsEnter: true,
      gatedListRace: true,
      serialPreferences: true,
      episodes: true,
      guideRetry: true,
      playbackRetry: true,
      liveCompatibilityFallback: true,
      hlsMsePreference: true,
      globalSearchScope: true,
      abandonedStart: true,
      search50000: true,
      boundedSearch90: true,
      errors,
      directory,
    }),
  );
} finally {
  await browser?.close();
  server?.kill("SIGTERM");
  await rm(mediaDir, { recursive: true, force: true });
}
