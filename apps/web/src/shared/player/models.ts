export const formatTime = (value: number) => {
  const n = Math.max(0, Math.floor(Number.isFinite(value) ? value : 0));
  return `${n >= 3600 ? Math.floor(n / 3600) + ":" : ""}${n >= 3600 ? String(Math.floor(n / 60) % 60).padStart(2, "0") : Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
};

export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export const SLEEP_MINUTES = [15, 30, 45, 60, 90, 120] as const;
export const ASPECTS = [
  "original",
  "16:9",
  "4:3",
  "21:9",
  "stretch",
  "zoom",
] as const;
export type Aspect = (typeof ASPECTS)[number];
export const ASPECT_NAMES: Record<Aspect, string> = {
  original: "Original",
  "16:9": "16:9",
  "4:3": "4:3",
  "21:9": "21:9",
  stretch: "Esticar",
  zoom: "Zoom",
};

export interface PlayerSettings {
  seekSeconds: number;
  controlsHideSeconds: number;
  upNextSeconds: number;
  clickToPause: boolean;
  doubleClickFullscreen: boolean;
  wheelVolume: boolean;
  miniPlayer: boolean;
}
export const DEFAULT_SETTINGS: PlayerSettings = {
  seekSeconds: 10,
  controlsHideSeconds: 3.5,
  upNextSeconds: 10,
  clickToPause: true,
  doubleClickFullscreen: true,
  wheelVolume: true,
  miniPlayer: true,
};
/** Member preferences may hold any subset of the player settings (phase G edits them). */
export function playerSettings(
  preferences: Record<string, unknown> = {},
): PlayerSettings {
  const saved = (preferences.player ?? {}) as Partial<PlayerSettings>;
  return { ...DEFAULT_SETTINGS, ...saved };
}

export const canResume = (position: number, duration: number) =>
  position > 10 && (!duration || position < duration * 0.95);

export function qualityLabel(height: number) {
  if (height >= 2000) return "4K";
  if (height >= 1400) return "1440p";
  if (height >= 1000) return "1080p";
  if (height >= 700) return "720p";
  return height > 0 ? "SD" : "";
}

export function stepSpeed(current: number, direction: 1 | -1) {
  if (direction > 0)
    return SPEEDS.find((speed) => speed > current + 0.001) ?? SPEEDS.at(-1)!;
  return (
    [...SPEEDS].reverse().find((speed) => speed < current - 0.001) ?? SPEEDS[0]
  );
}

export const nextAspect = (aspect: Aspect) =>
  ASPECTS[(ASPECTS.indexOf(aspect) + 1) % ASPECTS.length];

export function aspectStyle(aspect: Aspect): {
  objectFit: "contain" | "fill" | "cover";
  aspectRatio?: string;
} {
  if (aspect === "stretch") return { objectFit: "fill" };
  if (aspect === "zoom") return { objectFit: "cover" };
  if (aspect === "original") return { objectFit: "contain" };
  return { objectFit: "fill", aspectRatio: aspect.replace(":", " / ") };
}

export type TrackChoice = { lang?: string; label?: string } | "off";
export type TrackChoices = Record<
  string,
  { audio?: TrackChoice; sub?: TrackChoice; at: number }
>;
const MAX_CHOICES = 400;
export function rememberTrack(
  choices: TrackChoices,
  key: string,
  kind: "audio" | "sub",
  choice: TrackChoice,
): TrackChoices {
  const next = {
    ...choices,
    [key]: { ...choices[key], [kind]: choice, at: Date.now() },
  };
  const keys = Object.keys(next);
  if (keys.length <= MAX_CHOICES) return next;
  keys
    .sort((a, b) => next[a].at - next[b].at)
    .slice(0, keys.length - MAX_CHOICES)
    .forEach((old) => delete next[old]);
  return next;
}
export const recallTrack = (
  choices: TrackChoices,
  key: string,
  kind: "audio" | "sub",
) => choices[key]?.[kind];

export function shiftCue(
  cue: { startTime: number; endTime: number },
  original: { start: number; end: number },
  delay: number,
) {
  const at = (time: number) =>
    Math.max(0, Math.round((time + delay) * 1000) / 1000);
  cue.startTime = at(original.start);
  cue.endTime = at(original.end);
}

/** Typed digits pick the channel with that number, otherwise the n-th channel. */
export function channelFromDigits(
  digits: string,
  channels: { number?: number }[],
) {
  const wanted = Number(digits);
  const byNumber = channels.findIndex((channel) => channel.number === wanted);
  if (byNumber >= 0) return byNumber;
  return wanted >= 1 && wanted <= channels.length ? wanted - 1 : -1;
}

/** Logo stand-in: «RTP 1» → «R1», «Canal 3» → «C3», a one-word name keeps two letters. */
export function channelInitials(name: string, number?: number) {
  const words = name
    .replace(/^[A-Z]{2,3}\s*[:|]\s*/, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const mark =
    words.length > 1
      ? words
          .slice(0, 2)
          .map((word) => (/^\d+$/.test(word) ? word : word[0]))
          .join("")
      : (words[0] ?? "").slice(0, 2);
  return (mark || (number !== undefined ? String(number) : "TV"))
    .slice(0, 3)
    .toUpperCase();
}

const LANGUAGE_CODE = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i;
let languageNames: Intl.DisplayNames | undefined;
/** «pt» → «Português»; undefined when the text is not a known language code. */
export function languageName(code?: string) {
  const value = code?.trim();
  if (
    !value ||
    !LANGUAGE_CODE.test(value) ||
    /^(und|mul|zxx|mis)$/i.test(value)
  )
    return undefined;
  try {
    languageNames ??= new Intl.DisplayNames(["pt-PT"], { type: "language" });
    const name = languageNames.of(value);
    if (!name || name.toLowerCase() === value.toLowerCase()) return undefined;
    return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    return undefined;
  }
}
/** Streams often label tracks with a bare code; the member reads the language. */
export const trackLabel = (
  label: string | undefined,
  lang: string | undefined,
  fallback: string,
) => languageName(label) ?? (label || languageName(lang) || lang || fallback);

export const episodeLabel = (season: number, episode: number, title?: string) =>
  `T${season}:E${episode}${title ? ` · ${title}` : ""}`;
