import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { tvFixture, settleTV, startTVServer } from "./tv-fixture.mjs";
const directory = "/tmp/zeus-tv-layouts";
await mkdir(directory, { recursive: true });
const server = await startTVServer(5193);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const categories = [
  ["pt", "Portugal", "PT", 49],
  ["br", "Brasil", "BR", 595],
  ["es", "Espanha", "ES", 345],
  ["fr", "França", "FR", 759],
  ["de", "Alemanha", "DE", 1205],
  ["it", "Itália", "IT", 152],
].map(([id, name, country, count], index) => ({
  id,
  name,
  country,
  count,
  pinned: index === 0,
  hidden: false,
}));
const errors = [];
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 960 },
      reducedMotion: "reduce",
    });
    page.on("pageerror", (error) => errors.push(error.message));
    const fixture = await tvFixture(page);
    await page.route("**/api/iptv/lists/fixture", (route) =>
      route.fulfill({
        json: {
          fetchedAt: Date.now(),
          sections: { live: { categories, total: 3105, hiddenCount: 0 } },
        },
      }),
    );
    await page.goto("http://127.0.0.1:5193/tv");
    const capture = async (name) => {
      await settleTV(page);
      await page.locator(".tv-workspace").scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${directory}/${name}-${width}.png` });
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
        `${name} has no horizontal overflow`,
      );
    };
    // The Workspace opens straight on the first folder, the folders beside it.
    await page.locator(".tv-channel--row").first().waitFor();
    await expect(page.locator(".tv-workspace-category h2")).toHaveText(
      "Portugal",
    );
    await expect(
      page.getByRole("group", { name: "Vista dos portais e canais" }),
    ).toHaveCount(0);
    const portals = page.getByRole("navigation", { name: "Pastas" });
    await expect(portals.getByRole("button")).toHaveCount(6);
    await capture("workspace-portals");
    assert.ok(
      (await page.locator(".tv-channel-main").first().boundingBox()).height <=
        110,
      "list rows remain compact on mobile and desktop",
    );
    await page.locator(".tv-channel-main").first().focus();
    await page.keyboard.press("ArrowDown");
    assert.equal(
      await page
        .locator(".tv-channel-main")
        .nth(1)
        .evaluate((element) => element === document.activeElement),
      true,
      "down moves by one row",
    );
    await page
      .getByRole("button", {
        name: "Adicionar Canal 0 aos favoritos",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Remover Canal 0 dos favoritos",
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    await page
      .getByRole("button", { name: "★ Favoritos", exact: true })
      .click();
    await expect(page.locator(".tv-channel")).toHaveCount(1);
    await expect(page.locator(".tv-workspace-category > span")).toHaveText(
      "1 canal",
    );
    await page.getByRole("button", { name: "Todos", exact: true }).click();
    await expect(page.locator(".tv-workspace-category > span")).toHaveText(
      "49 canais",
    );
    await capture("workspace-channels");
    // One continuous list: End reaches the last channel, past the first page.
    await page.locator(".tv-channel-main").first().focus();
    await page.keyboard.press("End");
    await expect(
      page.locator('[aria-posinset="49"] .tv-channel-main'),
    ).toBeFocused();
    await page.getByLabel("Filtrar pastas").fill("franca");
    await expect(portals.getByRole("button")).toHaveCount(1);
    await portals.getByRole("button", { name: /França/ }).click();
    await expect(page.locator(".tv-workspace-category h2")).toHaveText(
      "França",
    );
    await page.getByLabel("Filtrar pastas").fill("zzzzzz");
    await expect(page.locator(".tv-workspace-no-match")).toHaveText(
      "Nenhuma pasta encontrada.",
    );
    await page.getByLabel("Filtrar pastas").fill("");
    await page.reload();
    await expect(page.locator(".tv-workspace-category h2")).toHaveText(
      "França",
    );
    assert.equal(
      fixture.starts.length,
      0,
      "browsing portals never starts a stream",
    );
    // Back in the TV, the last folder opens again.
    await page.goto("http://127.0.0.1:5193/tv");
    await expect(page.locator(".tv-workspace-category h2")).toHaveText(
      "França",
    );
    await portals.getByRole("button", { name: /Portugal/ }).click();
    await page.locator(".tv-channel-main").first().waitFor();
    if (width === 1440) await capture("workspace-waiting");
    const before = await page.locator(".tv-channel-main").first().boundingBox();
    await page.locator(".tv-channel-main").first().click();
    await page.locator(".tv-player").waitFor();
    assert.equal(fixture.starts.at(-1).section, "live");
    const row = await page.locator(".tv-channel-main").first().boundingBox();
    assert.deepEqual(row, before, "the first click never moves the rows");
    if (width === 1440) {
      await capture("workspace-preview");
      const list = await page
        .locator(".tv-workspace > .tv-live-results")
        .boundingBox();
      const preview = await page.locator(".tv-preview").boundingBox();
      assert.ok(row.height <= 80, "preview rows stay compact");
      assert.ok(
        Math.abs(preview.width - list.width) <= 2,
        "the preview is as wide as the channel list",
      );
    }
    if (width === 390)
      assert.equal(
        await page.locator(".tv-preview").count(),
        0,
        "on a phone a tap opens the player, with no preview below the list",
      );
    await page.getByRole("button", { name: "Fechar", exact: true }).click();
    await expect(page.locator(".tv-workspace")).toBeVisible();
    await page.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      responsiveViews: [1440, 390],
      workspaceOnly: true,
      keyboardRows: true,
      filtersAndPagePreserved: true,
      workspaceNavigationAndPlayback: true,
      screenshots: directory,
      errors,
    }),
  );
} finally {
  await browser.close();
  server.kill("SIGTERM");
}
