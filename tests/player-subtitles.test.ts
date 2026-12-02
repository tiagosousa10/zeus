import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SUBTITLE_PRESETS,
  matchingPreset,
  subtitleStyle,
  subtitleVariables,
} from "../apps/web/src/shared/player/subtitles";
import {
  fitsVideo,
  preferredLanguages,
  rankSubtitles,
} from "../apps/web/src/shared/player/online";
import { searchableTitle } from "../apps/web/src/features/tv/models/playback-helpers";

test("saved subtitle styles are kept within limits", () => {
  assert.deepEqual(subtitleStyle({}), SUBTITLE_PRESETS.classic);
  const s = subtitleStyle({
    subtitleStyle: {
      size: 900,
      color: "red",
      font: "comic",
      outline: -2,
      bold: true,
    },
  });
  assert.equal(s.size, 200);
  assert.equal(s.color, "#ffffff");
  assert.equal(s.font, "sans");
  assert.equal(s.outline, 0);
  assert.equal(s.bold, true);
  assert.equal(matchingPreset(SUBTITLE_PRESETS.yellow), "yellow");
});

test("older size, colour and background settings carry over", () => {
  const s = subtitleStyle({
    subtitleSize: "large",
    subtitleColor: "#ffe45c",
    subtitleBackground: "caixa",
  });
  assert.deepEqual(
    [s.size, s.color, s.background, s.outline],
    [130, "#ffe45c", 80, 0],
  );
});

test("the outline is drawn with shadows on every side", () => {
  const vars = subtitleVariables({ ...SUBTITLE_PRESETS.classic, shadow: 0 });
  const shadow = String((vars as Record<string, string>)["--subtitle-shadow"]);
  assert.equal(shadow.split(", ").length, 8);
  assert.equal(
    (subtitleVariables(SUBTITLE_PRESETS.box) as Record<string, string>)[
      "--subtitle-bg"
    ],
    "rgb(0 0 0 / 75%)",
  );
});

test("online subtitles that fit the video come first", () => {
  const list = [
    {
      fileId: 1,
      language: "pt-pt",
      release: "a",
      downloads: 9000,
      hearingImpaired: false,
      trusted: false,
      fps: 25,
    },
    {
      fileId: 2,
      language: "pt-pt",
      release: "b",
      downloads: 10,
      hearingImpaired: false,
      trusted: false,
      fps: 23.976,
    },
    {
      fileId: 3,
      language: "pt-pt",
      release: "c",
      downloads: 50,
      hearingImpaired: false,
      trusted: true,
      fps: 23.9,
    },
  ];
  assert.deepEqual(
    rankSubtitles(list, 23.976).map((s) => s.fileId),
    [3, 2, 1],
  );
  assert.deepEqual(
    rankSubtitles(list).map((s) => s.fileId),
    [3, 1, 2],
  );
  assert.equal(fitsVideo(list[0], 23.976), false);
  assert.equal(fitsVideo(list[2], undefined), false);
  assert.deepEqual(
    preferredLanguages({ subtitleLanguages: ["pt-BR", "xx", "en"] }),
    ["pt-br", "en"],
  );
  assert.deepEqual(preferredLanguages({}), ["pt-pt"]);
});

test("list names become searchable titles", () => {
  assert.deepEqual(searchableTitle("PT | O Último Farol (2024) 4K"), {
    title: "O Último Farol",
    year: 2024,
  });
  assert.deepEqual(searchableTitle("Matrix"), {
    title: "Matrix",
    year: undefined,
  });
});
