import test from "node:test";
import assert from "node:assert/strict";
import {
  categoryLanguage,
  parseTitle,
  versionsOf,
} from "../src/modules/iptv/models/titles.js";
import type { TVCategory, TVMovie } from "../../../packages/contracts/iptv.js";

test("titles lose language, year and quality tags", () => {
  const cases: [string, string, number | undefined, string | undefined][] = [
    ["PT | O Último Farol (2024)", "o ultimo farol", 2024, "PT"],
    ["|EN| The Last Lighthouse 4K", "the last lighthouse", undefined, "EN"],
    ["[ES] El Último Faro - 2024", "el ultimo faro", 2024, "ES"],
    ["PT-BR: Cidade de Deus", "cidade de deus", undefined, "BR"],
    ["Os Maias (PT)", "os maias", undefined, "PT"],
    [
      "Avatar: The Way of Water (2022) [LEG]",
      "avatar the way of water",
      2022,
      undefined,
    ],
    ["Matrix FHD HEVC", "matrix", undefined, undefined],
  ];
  for (const [name, key, year, language] of cases)
    assert.deepEqual(
      [parseTitle(name).key, parseTitle(name).year, parseTitle(name).language],
      [key, year, language],
      name,
    );
});

test("numbers that are part of the name stay in it", () => {
  assert.equal(parseTitle("1917").key, "1917");
  assert.equal(parseTitle("Blade Runner 2049").key, "blade runner 2049");
  assert.equal(parseTitle("Up - Altamente").key, "up altamente");
});

test("folders give the language when the title does not", () => {
  assert.equal(categoryLanguage("PT | Filmes"), "PT");
  assert.equal(categoryLanguage("Filmes Brasil"), "BR");
  assert.equal(categoryLanguage("EN | Movies 4K"), "EN");
  assert.equal(categoryLanguage("Ação"), undefined);
});

test("versions share the name and year, the preferred language first", () => {
  const cats: TVCategory[] = [
    { id: "pt", section: "movie", name: "Portugal", adult: false, count: 0 },
    { id: "en", section: "movie", name: "EN | Movies", adult: false, count: 0 },
  ];
  const m = (id: string, name: string, categoryId: string): TVMovie => ({
    id,
    name,
    categoryId,
    container: "mp4",
    adult: false,
  });
  const items = [
    m("1", "Dune (2021)", "pt"),
    m("2", "EN | Dune (2021)", "en"),
    m("3", "Dune (1984)", "en"),
    m("4", "Dune: Part Two", "pt"),
  ];
  assert.deepEqual(
    versionsOf(items[0], items, cats, "EN").map((v) => [v.id, v.language]),
    [
      ["2", "EN"],
      ["1", "PT"],
    ],
  );
  assert.deepEqual(
    versionsOf(items[3], items, cats).map((v) => v.id),
    ["4"],
  );
});
