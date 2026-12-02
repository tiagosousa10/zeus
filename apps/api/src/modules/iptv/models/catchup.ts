/** How an M3U channel exposes its archive (attributes catchup*). */
export type CatchupMode = "default" | "append" | "shift" | "flussonic" | "xc";
export interface M3UCatchup {
  mode: CatchupMode;
  days: number;
  /** Template that may carry provider credentials: never public. */
  source?: string;
}

const MODES: Record<string, CatchupMode> = {
  default: "default",
  append: "append",
  shift: "shift",
  timeshift: "shift",
  flussonic: "flussonic",
  "flussonic-hls": "flussonic",
  "flussonic-ts": "flussonic",
  fs: "flussonic",
  xc: "xc",
};

const positiveInt = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
};

export function xtreamArchiveDays(stream: {
  tv_archive?: unknown;
  tv_archive_duration?: unknown;
}): number | undefined {
  if (Number(stream.tv_archive) !== 1) return undefined;
  return positiveInt(stream.tv_archive_duration) ?? 1;
}

/** Channel attributes win over the #EXTM3U header defaults. */
export function m3uCatchup(
  attrs: Record<string, string>,
  header: Record<string, string>,
): M3UCatchup | undefined {
  const pick = (key: string) => attrs[key] ?? header[key];
  const mode =
    MODES[(pick("catchup") ?? pick("catchup-type") ?? "").toLowerCase()];
  if (!mode) return undefined;
  const source = pick("catchup-source");
  return {
    mode,
    days: positiveInt(pick("catchup-days")) ?? 1,
    ...(source ? { source } : {}),
  };
}

function zonedParts(time: number, timezone?: string) {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    return zonedParts(time, "UTC");
  }
  const parts = Object.fromEntries(
    format.formatToParts(time).map((p) => [p.type, p.value]),
  );
  return {
    Y: parts.year,
    m: parts.month,
    d: parts.day,
    H: parts.hour,
    M: parts.minute,
    S: parts.second,
  };
}

/** Xtream wants the start in the provider's local time and the length in minutes. */
export function xtreamTimeshiftUrl(
  origin: string,
  user: string,
  pass: string,
  id: string,
  start: number,
  durationSeconds: number,
  timezone?: string,
) {
  const p = zonedParts(start, timezone);
  const minutes = Math.max(1, Math.ceil(durationSeconds / 60));
  return `${origin}/timeshift/${user}/${pass}/${minutes}/${p.Y}-${p.m}-${p.d}:${p.H}-${p.M}/${id}.ts`;
}

function fillTemplate(template: string, start: number, duration: number) {
  const utc = Math.floor(start / 1000);
  const end = utc + duration;
  const p = zonedParts(start);
  const values: Record<string, string> = {
    utc: String(utc),
    start: String(utc),
    lutc: String(end),
    end: String(end),
    timestamp: String(utc),
    duration: String(duration),
    offset: String(Math.max(0, Math.floor(Date.now() / 1000) - utc)),
    Y: p.Y,
    m: p.m,
    d: p.d,
    H: p.H,
    M: p.M,
    S: p.S,
  };
  return template.replace(/\$?\{([A-Za-z]+)\}/g, (match, key: string) =>
    key in values ? values[key] : match,
  );
}

export function m3uCatchupUrl(
  live: string,
  catchup: M3UCatchup,
  start: number,
  duration: number,
): string | undefined {
  const utc = Math.floor(start / 1000);
  switch (catchup.mode) {
    case "default":
      return catchup.source
        ? fillTemplate(catchup.source, start, duration)
        : undefined;
    case "append":
      return catchup.source
        ? live + fillTemplate(catchup.source, start, duration)
        : undefined;
    case "shift": {
      const url = new URL(live);
      url.searchParams.set("utc", String(utc));
      url.searchParams.set("lutc", String(utc + duration));
      return url.href;
    }
    case "flussonic": {
      const url = new URL(live);
      const ts = url.pathname.match(/\/(?:mpegts|video\.ts)$/);
      url.pathname = ts
        ? url.pathname.replace(
            /\/(?:mpegts|video\.ts)$/,
            `/timeshift_abs-${utc}.ts`,
          )
        : url.pathname.replace(
            /\/(?:index|video|mono)\.m3u8$|\/?$/,
            `/index-${utc}-${duration}.m3u8`,
          );
      return url.href;
    }
    case "xc": {
      const match = new URL(live).pathname.match(
        /^\/(?:live\/)?([^/]+)\/([^/]+)\/(\d+)(?:\.\w+)?$/,
      );
      if (!match) return undefined;
      return xtreamTimeshiftUrl(
        new URL(live).origin,
        match[1],
        match[2],
        match[3],
        start,
        duration,
      );
    }
  }
}

/** Clamps a request to the archive: started already, within the kept days, ending by now. */
export function catchupWindow(
  request: { start: number; duration: number },
  archiveDays: number | undefined,
  now: number,
): { start: number; duration: number } | undefined {
  if (!archiveDays) return undefined;
  if (request.start >= now || request.start < now - archiveDays * 86_400_000)
    return undefined;
  const end = Math.min(request.start + request.duration * 1000, now);
  return {
    start: request.start,
    duration: Math.max(60, Math.round((end - request.start) / 1000)),
  };
}
