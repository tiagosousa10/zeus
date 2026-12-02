/** Device-wide and member-wide choices outside the player (phase G). */
export interface AppSettings {
  /** Interface zoom, 0.85 to 1.3. */
  uiScale: number;
  motion: "system" | "reduce" | "full";
  /** Arrows, Enter and back move focus across the app; gamepads too. */
  remoteNav: boolean;
  timeFormat: "24" | "12";
  startupPage: "portal" | "cinema" | "tv" | "tv-last" | "tv-guide";
  /** What the TV shows when opened without a specific page. */
  tvStart: "portals" | "last" | "guide";
  /** Seconds of live video kept ahead. */
  bufferSeconds: 10 | 30 | 60;
  streamFormat: "auto" | "compat";
  epgRefreshHours: 1 | 6 | 12 | 24;
  sourceFailover: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  uiScale: 1,
  motion: "system",
  remoteNav: true,
  timeFormat: "24",
  startupPage: "portal",
  tvStart: "portals",
  bufferSeconds: 30,
  streamFormat: "auto",
  epgRefreshHours: 1,
  sourceFailover: true,
};
export const UI_SCALE = { min: 0.85, max: 1.3, step: 0.05 } as const;

const oneOf = <T>(value: unknown, options: readonly T[], fallback: T): T =>
  options.includes(value as T) ? (value as T) : fallback;

/** Settings saved in member preferences, each one checked on its own. */
export function appSettings(
  preferences: Record<string, unknown> = {},
): AppSettings {
  const d = DEFAULT_APP_SETTINGS;
  const scale = Number(preferences.uiScale);
  return {
    uiScale: Number.isFinite(scale)
      ? Math.round(
          Math.min(UI_SCALE.max, Math.max(UI_SCALE.min, scale)) * 100,
        ) / 100
      : d.uiScale,
    motion: oneOf(preferences.motion, ["system", "reduce", "full"], d.motion),
    remoteNav: preferences.remoteNav !== false,
    timeFormat: oneOf(preferences.timeFormat, ["24", "12"], d.timeFormat),
    startupPage: oneOf(
      preferences.startupPage,
      ["portal", "cinema", "tv", "tv-last", "tv-guide"],
      d.startupPage,
    ),
    tvStart: oneOf(
      preferences.tvStart,
      ["portals", "last", "guide"],
      d.tvStart,
    ),
    bufferSeconds: oneOf(
      preferences.bufferSeconds,
      [10, 30, 60],
      d.bufferSeconds,
    ),
    streamFormat: oneOf(
      preferences.streamFormat,
      ["auto", "compat"],
      d.streamFormat,
    ),
    epgRefreshHours: oneOf(
      preferences.epgRefreshHours,
      [1, 6, 12, 24],
      d.epgRefreshHours,
    ),
    sourceFailover: preferences.sourceFailover !== false,
  };
}

/** Where "/" leads when the member opens Zeus. */
export function startupPath(page: AppSettings["startupPage"]) {
  return {
    portal: "/portal",
    cinema: "/cinema",
    tv: "/tv",
    "tv-last": "/tv#section=live&last=1",
    "tv-guide": "/tv#section=live&guide=1",
  }[page];
}

let hour12 = false;
/** Set once the member's choice is known; every clock in the app follows it. */
export function setTimeFormat(format: AppSettings["timeFormat"]) {
  hour12 = format === "12";
}
export function clock(value: number | Date) {
  return new Date(value).toLocaleTimeString(hour12 ? "en-US" : "pt-PT", {
    hour: hour12 ? "numeric" : "2-digit",
    minute: "2-digit",
    hour12,
  });
}
