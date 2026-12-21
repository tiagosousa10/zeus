import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpeg from "ffmpeg-static";
import { tvFixture, startTVServer } from "./tv-fixture.mjs";

const shots = "/tmp/zeus-tv-phase-f";
await mkdir(shots, { recursive: true });

// A real stream for films, channels and files kept on disk.
const mediaDir = await mkdtemp(join(tmpdir(), "zeus-tv-phase-f-"));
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
const server = await startTVServer(5200);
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
  const fixture = await tvFixture(page, { media: serveMedia, downloads: true });
  const prefs = () => fixture.getState().preferences ?? {};
  fixture.setSources([
    { listId: "other", listName: "Viagem", id: "5", name: "Canal 5" },
  ]);
  await page.goto(
    "http://127.0.0.1:5200/tv#section=movie&category=pt&detail=0",
  );

  // Online subtitles: search, best match first, attach and remember.
  await page.locator(".tv-resume").click();
  await expect(page.locator(".tv-player")).toBeVisible();
  await page.getByRole("button", { name: "Legendas", exact: true }).click();
  await page.getByRole("button", { name: /Procurar online/ }).click();
  const results = page.locator(".zp-results li");
  await expect(results).toHaveCount(2);
  await expect(results.first()).toContainText("Melhor correspondência");
  await expect(results.first()).toContainText("4812 downloads");
  await page.screenshot({ path: `${shots}/online-subtitles.png` });
  await page
    .getByRole("button", { name: "Usar Filme.0.2024.1080p.WEB" })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Array.from(document.querySelector("video").textTracks).map(
          (t) => `${t.label}:${t.mode}`,
        ),
      ),
    )
    .toContain("Português · OpenSubtitles:showing");
  await expect(page.getByText("Restam 4 downloads hoje.")).toBeVisible();
  const remembered = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("zeus.player.online") ?? "{}"),
  );
  assert.equal(Object.values(remembered)[0].fileId, 77);

  // Subtitle style: a preset and a fine adjustment, saved for the member.
  await page.getByRole("button", { name: "Voltar às legendas" }).click();
  await page.getByRole("button", { name: /Estilo das legendas/ }).click();
  await page.getByRole("radio", { name: /Amarelo/ }).click();
  await expect.poll(() => prefs().subtitleStyle?.color).toBe("#f5d36e");
  await page.getByRole("button", { name: "Tamanho mais" }).click();
  await expect.poll(() => prefs().subtitleStyle?.size).toBe(115);
  await expect
    .poll(() =>
      page
        .locator(".zp")
        .first()
        .evaluate((el) => el.style.getPropertyValue("--subtitle-color")),
    )
    .toBe("#f5d36e");
  await page.screenshot({ path: `${shots}/subtitle-style.png` });

  // Sources: the same film in another list, chosen by hand.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Mais", exact: true }).click();
  await page.getByRole("button", { name: "Fontes", exact: true }).click();
  const sources = page.getByRole("region", { name: "Fontes" });
  await expect(sources.getByText("Viagem")).toBeVisible();
  await page.screenshot({ path: `${shots}/sources.png` });
  await sources.getByRole("button", { name: "Usar" }).click();
  await expect
    .poll(
      () =>
        fixture.requests.filter((r) => r.path.endsWith("/play")).at(-1)?.path,
    )
    .toBe("/api/iptv/lists/other/play");
  assert.equal(fixture.starts.at(-1).id, "5");
  await page.getByRole("button", { name: "Fechar", exact: true }).click();

  // Downloads: from the detail to the queue, pause, resume and offline play.
  await page.getByRole("button", { name: "⬇ Descarregar" }).click();
  await expect.poll(() => fixture.downloads.length).toBe(1);
  await expect(
    page.getByRole("button", { name: /Download: 0%/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "⬇ Downloads" }).click();
  await expect(page.getByRole("heading", { name: "Downloads" })).toBeVisible();
  await page.getByRole("button", { name: "⏸ Pausar", exact: true }).click();
  await expect(page.getByText(/Em pausa/)).toBeVisible();
  await page.getByRole("button", { name: "▶ Retomar" }).click();
  await expect(page.getByText(/A descarregar/)).toBeVisible();
  fixture.downloads[0].status = "done";
  fixture.downloads[0].bytes = 1000;
  fixture.downloads[0].doneAt = Date.now();
  await page.reload();
  await expect(page.getByText("NO DISPOSITIVO · 1")).toBeVisible();
  await page.screenshot({ path: `${shots}/downloads.png` });
  const startsBefore = fixture.starts.length;
  await page.getByRole("button", { name: "▶ Ver offline" }).click();
  await expect(page.locator(".tv-player video")).toHaveAttribute(
    "src",
    "/api/downloads/d1/file",
  );
  assert.equal(fixture.starts.length, startsBefore, "no provider stream");
  await page.getByRole("button", { name: "Fechar", exact: true }).click();

  // A download from another list opens that list to play from the disk.
  fixture.downloads.push({
    ...fixture.downloads[0],
    id: "d9",
    listId: "other",
    itemId: "3",
    title: "Viagem Filme 3",
  });
  await page.goto("http://127.0.0.1:5200/tv#section=movie&downloads=1");
  await page.reload();
  await page
    .locator(".tv-download")
    .filter({ hasText: "Viagem Filme 3" })
    .getByRole("button", { name: "▶ Ver offline" })
    .click();
  await expect(page.locator(".tv-player video")).toHaveAttribute(
    "src",
    "/api/downloads/d9/file",
  );
  assert.equal(
    await page.evaluate(() => sessionStorage.getItem("zeus-tv-list")),
    "other",
  );
  assert.equal(fixture.starts.length, startsBefore, "still no provider stream");
  await page.getByRole("button", { name: "Fechar", exact: true }).click();

  // Series episodes can be downloaded one by one.
  await page.goto(
    "http://127.0.0.1:5200/tv#section=series&category=pt&detail=0",
  );
  await page.getByRole("button", { name: /^Descarregar O caminho 2$/ }).click();
  await expect.poll(() => fixture.downloads.at(-1)?.episodeId).toBe("e1");

  // Settings: OpenSubtitles key, optional login and subtitle presets.
  await page.goto("http://127.0.0.1:5200/definicoes#legendas");
  await page
    .getByLabel("Chave da API do OpenSubtitles")
    .fill("abcdef0123456789abcdef01");
  await page.getByLabel("Utilizador do OpenSubtitles (opcional)").fill("tiago");
  await page.getByLabel("Palavra-passe do OpenSubtitles").fill("segredo-os");
  await page
    .locator("#definicao-opensubtitles")
    .getByRole("button", { name: "Guardar", exact: true })
    .click();
  await expect
    .poll(() => prefs().openSubtitles)
    .toEqual({
      key: "abcdef0123456789abcdef01",
      username: "tiago",
      password: "segredo-os",
    });
  await expect(page.getByRole("radio", { name: /Amarelo/ })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await page.screenshot({ path: `${shots}/account.png`, fullPage: true });
  await page.close();
  assert.deepEqual(errors, []);
  console.log(
    "TV phase F passed: online subtitles, remembered choice, subtitle style, sources, downloads queue and offline play, episode download, account settings.",
  );
} finally {
  await browser.close();
  server.kill();
}
