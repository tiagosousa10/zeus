import { test } from "node:test";
import assert from "node:assert/strict";
import {
  aspectStyle,
  canResume,
  channelFromDigits,
  channelInitials,
  episodeLabel,
  languageName,
  trackLabel,
  nextAspect,
  qualityLabel,
  rememberTrack,
  recallTrack,
  shiftCue,
  stepSpeed,
  type TrackChoices,
} from "../apps/web/src/shared/player/models";
import { PlaybackRecovery } from "../apps/web/src/shared/player/recovery";
import { parentMenu } from "../apps/web/src/shared/player/usePlayer";

test("resume only between 10 s and 95 %", () => {
  assert.equal(canResume(5, 1000), false);
  assert.equal(canResume(10.5, 1000), true);
  assert.equal(canResume(949, 1000), true);
  assert.equal(canResume(951, 1000), false);
  assert.equal(canResume(120, 0), true);
});

test("quality labels follow the video height", () => {
  assert.equal(qualityLabel(2160), "4K");
  assert.equal(qualityLabel(1440), "1440p");
  assert.equal(qualityLabel(1080), "1080p");
  assert.equal(qualityLabel(720), "720p");
  assert.equal(qualityLabel(480), "SD");
  assert.equal(qualityLabel(0), "");
});

test("speed steps stay within the offered list", () => {
  assert.equal(stepSpeed(1, 1), 1.25);
  assert.equal(stepSpeed(2, 1), 2);
  assert.equal(stepSpeed(0.25, -1), 0.25);
  assert.equal(stepSpeed(1.1, -1), 1);
});

test("aspect cycles and maps to CSS", () => {
  assert.equal(nextAspect("original"), "16:9");
  assert.equal(nextAspect("zoom"), "original");
  assert.deepEqual(aspectStyle("stretch"), { objectFit: "fill" });
  assert.deepEqual(aspectStyle("zoom"), { objectFit: "cover" });
  assert.equal(aspectStyle("original").objectFit, "contain");
  assert.equal(aspectStyle("16:9").aspectRatio, "16 / 9");
});

test("track choices are remembered per content and capped at 400", () => {
  let choices: TrackChoices = {};
  for (let i = 0; i < 410; i++)
    choices = rememberTrack(choices, `movie:${i}`, "sub", { lang: "pt" });
  assert.equal(Object.keys(choices).length, 400);
  assert.equal(recallTrack(choices, "movie:0", "sub"), undefined);
  assert.deepEqual(recallTrack(choices, "movie:409", "sub"), { lang: "pt" });
  choices = rememberTrack(choices, "movie:409", "sub", "off");
  assert.equal(recallTrack(choices, "movie:409", "sub"), "off");
});

test("subtitle cues shift from their original times", () => {
  const cue = { startTime: 10, endTime: 12 };
  const original = { start: 10, end: 12 };
  shiftCue(cue, original, 0.3);
  assert.deepEqual(cue, { startTime: 10.3, endTime: 12.3 });
  shiftCue(cue, original, -11);
  assert.deepEqual(cue, { startTime: 0, endTime: 1 });
});

test("typed digits resolve channel number or position", () => {
  const channels = [{ number: 7 }, { number: 12 }, {}];
  assert.equal(channelFromDigits("12", channels), 1);
  assert.equal(channelFromDigits("3", channels), 2);
  assert.equal(channelFromDigits("99", channels), -1);
});

test("recovery honours a custom budget for VOD", () => {
  const queued: (() => void)[] = [];
  const delays: number[] = [];
  const recovery = new PlaybackRecovery(
    () => {},
    (f, delay) => {
      queued.push(f);
      delays.push(delay);
      return () => {};
    },
    { attempts: 3, base: 2000 },
  );
  for (let n = 0; n < 3; n++) {
    assert.equal(recovery.fail(), true);
    queued.shift()!();
  }
  assert.equal(recovery.fail(), false);
  assert.deepEqual(delays, [2000, 4000, 8000]);
});

test("channels without a logo show initials per word", () => {
  assert.equal(channelInitials("RTP 1"), "R1");
  assert.equal(channelInitials("Canal 3"), "C3");
  assert.equal(channelInitials("SIC Notícias"), "SN");
  assert.equal(channelInitials("PT: RTP 2"), "R2");
  assert.equal(channelInitials("CNN"), "CN");
  assert.equal(channelInitials("", 7), "7");
});

test("bare language codes become language names", () => {
  assert.equal(languageName("pt"), "Português");
  assert.equal(languageName("eng"), "Inglês");
  assert.equal(languageName("und"), undefined);
  assert.equal(languageName("English"), undefined);
  assert.equal(trackLabel("en", "en", "Faixa 1"), "Inglês");
  assert.equal(trackLabel("Comentário", "pt", "Faixa 1"), "Comentário");
  assert.equal(trackLabel("", "por", "Faixa 1"), "Português");
  assert.equal(trackLabel(undefined, undefined, "Faixa 1"), "Faixa 1");
});

test("episodes share one label format", () => {
  assert.equal(episodeLabel(1, 2, "Piloto"), "T1:E2 · Piloto");
  assert.equal(episodeLabel(3, 10), "T3:E10");
});

test("Esc in a sub-menu returns to its parent", () => {
  assert.equal(parentMenu("online"), "subs");
  assert.equal(parentMenu("subStyle"), "subs");
  assert.equal(parentMenu("speed"), "settings");
  assert.equal(parentMenu("subs"), null);
  assert.equal(parentMenu("more"), null);
});
