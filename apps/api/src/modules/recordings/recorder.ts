import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { rm, stat } from "node:fs/promises";
import bundledFfmpeg from "ffmpeg-static";
import { nativeEnvironment } from "../../../../../packages/local-config/process-env.cjs";

// The CommonJS package exports a path; NodeNext interprets its declarations differently.
const bundledPath: unknown = bundledFfmpeg;
const ffmpeg =
  process.env.ZEUS_FFMPEG_PATH ||
  (typeof bundledPath === "string"
    ? bundledPath.replace("app.asar/", "app.asar.unpacked/")
    : null);

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

/**
 * Appends a live MPEG-TS stream to a file until `until`, reconnecting when the
 * provider drops it. `attempts` bounds consecutive connections without video.
 */
export async function captureStream({
  open,
  file,
  until,
  signal,
  now = Date.now,
  onBytes = () => {},
  retryDelay = 2000,
  attempts = 5,
}: {
  open: (signal: AbortSignal) => Promise<Response>;
  file: string;
  until: number;
  signal: AbortSignal;
  now?: () => number;
  onBytes?: (bytes: number) => void;
  retryDelay?: number;
  attempts?: number;
}): Promise<{ bytes: number; complete: boolean }> {
  const out = createWriteStream(file, { flags: "a" });
  let bytes = 0;
  let failures = 0;
  let lastError: unknown;
  try {
    while (!signal.aborted && now() < until && failures < attempts) {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), Math.max(0, until - now()));
      const combined = AbortSignal.any([signal, stop.signal]);
      try {
        const response = await open(combined);
        if (!response.ok || !response.body)
          throw new Error(`O fornecedor respondeu ${response.status}.`);
        const reader = response.body.getReader();
        const before = bytes;
        combined.addEventListener("abort", () => void reader.cancel(), {
          once: true,
        });
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!out.write(value))
            await new Promise((resolve) => out.once("drain", resolve));
          bytes += value.byteLength;
          onBytes(bytes);
        }
        // A connection that delivered video resets the budget.
        if (bytes > before) failures = 0;
        else if (!combined.aborted) failures++;
      } catch (error) {
        if (combined.aborted) break;
        lastError = error;
        failures++;
      } finally {
        clearTimeout(timer);
      }
      if (!signal.aborted && now() < until) await wait(retryDelay, signal);
    }
  } finally {
    await new Promise<void>((resolve) => out.end(resolve));
  }
  if (!bytes && lastError) throw lastError;
  return { bytes, complete: signal.aborted || now() >= until };
}

/** Copies the recorded MPEG-TS into a seekable MP4; keeps the TS when it cannot. */
export async function finalizeRecording(ts: string, mp4: string) {
  if (ffmpeg) {
    const ok = await new Promise<boolean>((resolve) => {
      const child = spawn(
        ffmpeg,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-y",
          "-i",
          ts,
          "-c",
          "copy",
          "-movflags",
          "+faststart",
          mp4,
        ],
        { stdio: "ignore", env: { ...nativeEnvironment() } },
      );
      child.on("error", () => resolve(false));
      child.on("close", (code) => resolve(code === 0));
    });
    if (ok) {
      await rm(ts, { force: true });
      return { file: mp4, size: (await stat(mp4)).size };
    }
    await rm(mp4, { force: true });
  }
  return { file: ts, size: (await stat(ts)).size };
}
