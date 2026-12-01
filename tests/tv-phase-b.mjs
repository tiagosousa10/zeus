import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpeg from "ffmpeg-static";
import { tvFixture, startTVServer } from "./tv-fixture.mjs";

const shots = "/tmp/zeus-tv-phase-b";
await mkdir(shots, { recursive: true });

// Workspace preview, sort, hide/undo, hidden channels, the player channel
// panel, the ten-day guide and extra guide sources.
// A real stream, so channels only count as watched once they play.
const mediaDir = await mkdtemp(join(tmpdir(), "zeus-tv-phase-b-"));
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
const server = await startTVServer(5196);
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});
const errors = [];
const prefs = (fixture) => fixture.getState().tv?.fixture ?? {};
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    reducedMotion: "reduce",
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() =>
    localStorage.setItem("zeus-tv-live-layout", "workspace"),
  );
  const fixture = await tvFixture(page, { media: serveMedia });
  await page.goto("http://127.0.0.1:5196/tv#section=live&category=pt");
  await page.locator(".tv-channel-main").first().waitFor();

  // First click previews in the third column, the second opens the player.
  const starts = fixture.starts.length;
  await page.locator(".tv-channel-main").nth(1).click();
  const preview = page.getByRole("complementary", {
    name: "Pré-visualização de Canal 1",
  });
  await expect(preview).toBeVisible();
  await expect(preview.locator(".zp--inline")).toHaveCount(1);
  await expect.poll(() => fixture.starts.length).toBe(starts + 1);
  await page.screenshot({ path: `${shots}/workspace-preview.png` });
  await page.locator(".tv-channel-main").nth(1).click();
  await expect(page.locator(".tv-player:not(.zp--mini)")).toBeVisible();
  assert.equal(
    fixture.starts.length,
    starts + 1,
    "expanding keeps the session",
  );

  // The channel panel searches the category without changing channel.
  await page.locator(".tv-player").focus();
  await page.keyboard.press("Enter");
  const panel = page.getByRole("region", { name: "Canais" });
  await expect(panel).toBeVisible();
  await page.screenshot({ path: `${shots}/player-channels.png` });
  await panel
    .getByRole("searchbox", { name: "Procurar nesta categoria" })
    .fill("Canal 4");
  const channel4 = panel
    .locator("li")
    .filter({ has: page.getByText("Canal 4", { exact: true }) })
    .getByRole("button")
    .first();
  await expect(channel4).toBeVisible();
  assert.equal(fixture.starts.length, starts + 1, "browsing never zaps");
  await channel4.click();
  await expect(panel).toHaveCount(0);
  await expect.poll(() => fixture.starts.at(-1)?.id).toBe("4");
  await page.getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(page.locator(".tv-player")).toHaveCount(0);
  await expect
    .poll(() => Object.keys(prefs(fixture).watched ?? {}).sort())
    .toEqual(["1", "4"]);

  // Sorting is saved per list and asked from the server.
  await page
    .getByRole("combobox", { name: "Ordenar canais" })
    .selectOption("name");
  await expect.poll(() => prefs(fixture).liveSort).toBe("name");
  assert.ok(
    fixture.requests.some(
      (r) => r.path.includes("/categories/pt") && r.query.includes("sort=name"),
    ),
  );

  // Hiding offers undo, then lists the channel under Gerir pastas.
  await page
    .getByRole("button", { name: "Esconder Canal 10", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Canal 10 escondido" }),
  ).toBeVisible();
  await expect.poll(() => prefs(fixture).hiddenItems?.live).toEqual(["10"]);
  await page.getByRole("button", { name: "Anular", exact: true }).click();
  await expect.poll(() => prefs(fixture).hiddenItems?.live).toEqual([]);
  await page
    .getByRole("button", { name: "Esconder Canal 10", exact: true })
    .click();
  await expect.poll(() => prefs(fixture).hiddenItems?.live).toEqual(["10"]);
  await page.getByRole("button", { name: "⚙ Pastas", exact: true }).click();
  await page.getByRole("button", { name: "Canais escondidos · 1" }).click();
  const hidden = page.getByRole("dialog");
  await expect(hidden.getByText("Canal 10", { exact: true })).toBeVisible();
  await hidden.getByRole("button", { name: "Mostrar", exact: true }).click();
  await expect.poll(() => prefs(fixture).hiddenItems?.live).toEqual([]);
  await page.keyboard.press("Escape");

  // Virtual folders appear in the Workspace once there is history.
  await expect(
    page
      .getByRole("navigation", { name: "Portais do workspace" })
      .getByRole("button", {
        name: /Vistos recentemente/,
      }),
  ).toBeVisible();

  // Ten days, hour steps and the selected programme panel.
  await page.goto("http://127.0.0.1:5196/tv#section=live&guide=1");
  await page.getByRole("button", { name: "Hoje", exact: true }).waitFor();
  assert.equal(
    await page
      .locator(".tv-guide-filters .tv-toolbar")
      .first()
      .locator("button")
      .count(),
    10,
  );
  await expect(
    page.getByRole("button", { name: "Avançar uma hora" }),
  ).toBeVisible();
  await page.screenshot({ path: `${shots}/guide.png` });

  // Extra guide sources are sent with the list; stored ones only by reference.
  await page.getByRole("button", { name: /^Menu da conta/ }).click();
  await page.getByRole("menuitem", { name: "Configuração da TV" }).click();
  await page
    .getByRole("button", { name: "Editar", exact: true })
    .first()
    .click();
  await page
    .getByRole("textbox", { name: "Endereço XMLTV extra" })
    .fill("https://epg.example.test/guia.xml.gz");
  await page
    .getByRole("button", { name: "Adicionar fonte", exact: true })
    .click();
  await page.getByRole("checkbox", { name: /Preencher lacunas/ }).check();
  await expect(page.getByText("45 de 49 canais com guia")).toBeVisible();
  await page.screenshot({ path: `${shots}/guide-sources.png` });
  await page
    .getByRole("button", { name: "Guardar lista", exact: true })
    .click();
  await expect
    .poll(() => fixture.getState().iptv.find((l) => l.id === "fixture"))
    .toMatchObject({
      epgSources: ["https://epg.example.test/guia.xml.gz"],
      epgFillGaps: true,
    });
  await page.close();
  assert.deepEqual(errors, []);
  console.log(
    "TV phase B passed: workspace preview, panel search/zap, watched, sort, hide/undo/restore, virtual folders, ten-day guide, guide sources.",
  );
} finally {
  await browser.close();
  server.kill();
}
