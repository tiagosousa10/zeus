import { useEffect, useRef, useState, type RefObject } from "react";
import { api } from "../services/api";
import { readStored, writeStored } from "./storage";
import type { TracksController } from "./useTracks";

/** What OpenSubtitles needs to find a video's subtitles. */
export interface OnlineSubtitleQuery {
  contentKey: string;
  query: string;
  year?: number;
  season?: number;
  episode?: number;
  imdbId?: string;
  tmdbId?: string;
}
export interface OnlineSubtitle {
  fileId: number;
  language: string;
  release: string;
  fps?: number;
  downloads: number;
  hearingImpaired: boolean;
  trusted: boolean;
}
export const ONLINE_LANGUAGES: [string, string][] = [
  ["pt-pt", "Português"],
  ["pt-br", "Português (BR)"],
  ["en", "Inglês"],
  ["es", "Espanhol"],
  ["fr", "Francês"],
];
const LANGUAGE_NAMES = Object.fromEntries(ONLINE_LANGUAGES);
const CHOSEN_KEY = "zeus.player.online";
const MAX_CHOSEN = 400;
/** Subtitles made for a frame rate this close play in sync. */
export const FPS_TOLERANCE = 0.15;

type Chosen = Record<string, { fileId: number; language: string; at: number }>;

export const onlineLabel = (language: string) =>
  `${LANGUAGE_NAMES[language] ?? language.toUpperCase()} · OpenSubtitles`;

export const fitsVideo = (s: OnlineSubtitle, fps?: number) =>
  !!fps && !!s.fps && Math.abs(s.fps - fps) <= FPS_TOLERANCE;

/** Best first: fits the video, then trusted uploaders, then most downloaded. */
export function rankSubtitles(list: OnlineSubtitle[], fps?: number) {
  return [...list].sort(
    (a, b) =>
      Number(fitsVideo(b, fps)) - Number(fitsVideo(a, fps)) ||
      Number(b.trusted) - Number(a.trusted) ||
      b.downloads - a.downloads,
  );
}

export function preferredLanguages(preferences: Record<string, unknown>) {
  const saved = preferences.subtitleLanguages;
  const codes = (Array.isArray(saved) ? saved : ["pt-PT"]).map((c) =>
    String(c).toLowerCase(),
  );
  const known = codes.filter((c) => c in LANGUAGE_NAMES);
  return known.length ? known : ["pt-pt"];
}

export function searchSubtitles(
  q: OnlineSubtitleQuery,
  languages: string[],
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({
    query: q.query,
    languages: languages.join(","),
  });
  for (const key of ["year", "season", "episode", "imdbId", "tmdbId"] as const)
    if (q[key] !== undefined) params.set(key, String(q[key]));
  return api<OnlineSubtitle[]>(`/subtitles/online?${params}`, { signal });
}

async function fetchSubtitle(fileId: number) {
  const response = await fetch(`/api/subtitles/online/${fileId}`, {
    credentials: "include",
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error || "Não foi possível obter esta legenda.");
  }
  const remaining = response.headers.get("x-subtitles-remaining");
  return {
    url: URL.createObjectURL(
      new Blob([await response.text()], { type: "text/vtt" }),
    ),
    remaining: remaining === null ? undefined : Number(remaining),
  };
}

/** Frames per second measured from the frames the browser paints. */
export function useVideoFps(video: RefObject<HTMLVideoElement | null>) {
  const [fps, setFps] = useState<number>();
  useEffect(() => {
    const v = video.current as
      | (HTMLVideoElement & {
          requestVideoFrameCallback?: (
            cb: (now: number, meta: { mediaTime: number }) => void,
          ) => number;
          cancelVideoFrameCallback?: (id: number) => void;
        })
      | null;
    if (!v?.requestVideoFrameCallback) return;
    const gaps: number[] = [];
    let last: number | undefined;
    let handle = 0;
    const frame = (_: number, meta: { mediaTime: number }) => {
      if (last !== undefined) {
        const gap = meta.mediaTime - last;
        if (gap > 0 && gap < 0.2) gaps.push(gap);
      }
      last = meta.mediaTime;
      if (gaps.length < 60) handle = v.requestVideoFrameCallback!(frame);
      else {
        const sorted = gaps.sort((a, b) => a - b);
        setFps(Math.round((1 / sorted[sorted.length >> 1]) * 1000) / 1000);
      }
    };
    handle = v.requestVideoFrameCallback(frame);
    return () => v.cancelVideoFrameCallback?.(handle);
  }, [video]);
  return fps;
}

/** Adds online subtitles to the video and puts back the one chosen for this title. */
export function useOnlineSubtitles(
  video: RefObject<HTMLVideoElement | null>,
  tracks: TracksController,
  online?: OnlineSubtitleQuery,
) {
  const [remaining, setRemaining] = useState<number>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<number>();
  const urls = useRef<string[]>([]);
  const selectRef = useRef(tracks.selectSub);
  selectRef.current = tracks.selectSub;
  const contentKey = online?.contentKey;

  const attach = async (fileId: number, language: string, select: boolean) => {
    const element = video.current;
    if (!element) return;
    const { url, remaining } = await fetchSubtitle(fileId);
    urls.current.push(url);
    if (remaining !== undefined) setRemaining(remaining);
    element.querySelector("track[data-online]")?.remove();
    const track = document.createElement("track");
    track.kind = "subtitles";
    track.label = onlineLabel(language);
    track.srclang = language;
    track.src = url;
    track.dataset.online = String(fileId);
    element.append(track);
    if (!select) return;
    track.track.mode = "showing";
    const all = Array.from(element.textTracks).filter(
      (t) => t.kind === "subtitles" || t.kind === "captions",
    );
    selectRef.current(all.indexOf(track.track));
  };

  useEffect(() => {
    if (!contentKey) return;
    const element = video.current;
    const saved = readStored<Chosen>(CHOSEN_KEY, {})[contentKey];
    if (saved) void attach(saved.fileId, saved.language, true).catch(() => {});
    const created = urls.current;
    return () => {
      element?.querySelector("track[data-online]")?.remove();
      created.forEach((url) => URL.revokeObjectURL(url));
      created.length = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentKey]);

  const choose = async (s: OnlineSubtitle) => {
    if (!contentKey) return;
    setBusy(s.fileId);
    setError("");
    try {
      await attach(s.fileId, s.language, true);
      const chosen = readStored<Chosen>(CHOSEN_KEY, {});
      chosen[contentKey] = {
        fileId: s.fileId,
        language: s.language,
        at: Date.now(),
      };
      const kept = Object.entries(chosen)
        .sort(([, a], [, b]) => b.at - a.at)
        .slice(0, MAX_CHOSEN);
      writeStored(CHOSEN_KEY, Object.fromEntries(kept));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };
  return { choose, remaining, error, busy };
}
