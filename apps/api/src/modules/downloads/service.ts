import { randomUUID } from "node:crypto";
import { createWriteStream, existsSync, statSync } from "node:fs";
import {
  mkdir,
  readFile,
  rename,
  rm,
  statfs,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import type {
  TVMovie,
  TVSeries,
} from "../../../../../packages/contracts/iptv.js";
import { config } from "../../lib/config.js";
import { DomainError } from "../../lib/domain-error.js";
import { safeFetch, safeStream } from "../../lib/safe-fetch.js";
import { upstreamFor } from "../iptv/services/account.js";
import { getAccount, getCatalog, getSeries } from "../iptv/services/cache.js";
import { findList } from "../iptv/services/lists.js";
import { visibleItem } from "../iptv/models/views.js";

/** Downloads only exist in the Mac app, where this API runs on the member's computer. */
export const downloadsEnabled = () => process.env.ZEUS_DOWNLOADS === "1";
/** Downloads stop before the disk gets this full. */
const MIN_FREE_BYTES = 2 * 1024 ** 3;
const SAVE_EVERY = 8 * 1024 * 1024;
const MAX_ITEMS = 500;
const TYPES: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
};

export const downloadInput = z.object({
  listId: z.string().min(1).max(200),
  section: z.enum(["movie", "series"]),
  id: z.string().min(1).max(200),
  episodeId: z.string().min(1).max(200).optional(),
});
export type DownloadInput = z.infer<typeof downloadInput>;

export interface Download {
  id: string;
  userId: string;
  listId: string;
  section: "movie" | "series";
  itemId: string;
  episodeId?: string;
  title: string;
  subtitle?: string;
  poster?: string;
  container: string;
  status: "queued" | "downloading" | "paused" | "done" | "failed";
  bytes: number;
  total?: number;
  error?: string;
  createdAt: number;
  doneAt?: number;
}

type Opener = (
  item: Download,
  headers: Record<string, string>,
  signal: AbortSignal,
) => Promise<Response>;

const dir = () => join(config.dataDir, "downloads");
const indexPath = () => join(dir(), "index.json");
const partPath = (d: Download) => join(dir(), `${d.id}.part`);
export const filePath = (d: Download) => join(dir(), `${d.id}.${d.container}`);
const posterPath = (d: Download) => join(dir(), `${d.id}.jpg`);

let items: Download[] | undefined;
let active: { id: string; controller: AbortController } | undefined;
let pumping: Promise<void> | undefined;
let saving = Promise.resolve();
let clock = () => Date.now();
let shuttingDown = false;

/** The provider file of a film or episode, asked again at every (re)start. */
let openUpstream: Opener = async (item, headers, signal) => {
  const found = await findList(item.userId, item.listId);
  if (!found) throw new Error("A lista IPTV já não existe.");
  const catalog = await getCatalog(item.userId, found.list);
  if (!visibleItem(catalog, found.prefs, item.section, item.itemId))
    throw new Error("O título já não está disponível nesta lista.");
  const account = await getAccount(item.userId, found.list);
  const detail =
    item.section === "series"
      ? await getSeries(item.userId, found.list, item.itemId)
      : undefined;
  const upstream = upstreamFor(found.list, catalog, detail, account, {
    section: item.section,
    id: item.itemId,
    episodeId: item.episodeId ?? "",
  } as Parameters<typeof upstreamFor>[4]);
  if (!upstream || upstream.kind !== "file")
    throw new Error("Este título não pode ser descarregado.");
  return safeStream(upstream.url, { headers, signal, timeout: 30_000 });
};

export function setDownloadTestHooks(hooks: {
  open?: Opener;
  now?: () => number;
}) {
  if (hooks.open) openUpstream = hooks.open;
  if (hooks.now) clock = hooks.now;
}

async function load(): Promise<Download[]> {
  if (items) return items;
  const raw = await readFile(indexPath(), "utf8").catch(() => "[]");
  try {
    const parsed = JSON.parse(raw);
    items = Array.isArray(parsed) ? parsed : [];
  } catch {
    items = [];
  }
  return items;
}

/** Writes are chained so a slow disk never interleaves two index files. */
function save() {
  saving = saving.then(async () => {
    await mkdir(dir(), { recursive: true });
    const tmp = indexPath() + ".tmp";
    await writeFile(tmp, JSON.stringify(items ?? []));
    await rename(tmp, indexPath());
  });
  return saving.catch(() => {});
}

export function publicDownload(d: Download) {
  const { userId: _userId, poster: _poster, ...rest } = d;
  return { ...rest, hasPoster: existsSync(posterPath(d)) };
}

async function freeBytes() {
  try {
    const stats = await statfs(dir());
    return stats.bavail * stats.bsize;
  } catch {
    return Infinity;
  }
}

export async function listDownloads(userId: string) {
  const all = await load();
  await mkdir(dir(), { recursive: true });
  const mine = all.filter((d) => d.userId === userId);
  return {
    enabled: downloadsEnabled(),
    folder: dir(),
    free: await freeBytes(),
    used: mine
      .filter((d) => d.status === "done")
      .reduce((n, d) => n + (d.total ?? d.bytes), 0),
    items: mine.map(publicDownload),
  };
}

const owned = async (userId: string, id: string) => {
  const found = (await load()).find((d) => d.id === id && d.userId === userId);
  if (!found)
    throw new DomainError("not_found", { error: "Download não encontrado." });
  return found;
};

export async function addDownload(userId: string, input: DownloadInput) {
  if (!downloadsEnabled())
    throw new DomainError("unavailable", {
      error: "Os downloads só existem na app para Mac.",
    });
  const all = await load();
  const existing = all.find(
    (d) =>
      d.userId === userId &&
      d.listId === input.listId &&
      d.section === input.section &&
      d.itemId === input.id &&
      d.episodeId === input.episodeId,
  );
  if (existing) {
    if (existing.status === "failed" || existing.status === "paused") {
      existing.status = "queued";
      existing.error = undefined;
      await save();
      pump();
    }
    return publicDownload(existing);
  }
  if (all.filter((d) => d.userId === userId).length >= MAX_ITEMS)
    throw new DomainError("conflict", {
      error: "Tens demasiados downloads. Apaga alguns primeiro.",
    });
  const found = await findList(userId, input.listId);
  if (!found)
    throw new DomainError("not_found", { error: "Lista IPTV não encontrada." });
  const catalog = await getCatalog(userId, found.list);
  const item = visibleItem(catalog, found.prefs, input.section, input.id) as
    TVMovie | TVSeries | undefined;
  if (!item)
    throw new DomainError("not_found", {
      error: "Este conteúdo não está disponível.",
    });
  let container = (item as TVMovie).container ?? "mp4";
  let subtitle: string | undefined;
  if (input.section === "series") {
    const detail = await getSeries(userId, found.list, input.id);
    const episode = detail?.seasons
      .flatMap((s) => s.episodes)
      .find((e) => e.id === input.episodeId);
    if (!episode)
      throw new DomainError("not_found", {
        error: "Este episódio não está disponível.",
      });
    container = episode.container;
    subtitle = `T${episode.season} E${episode.number} · ${episode.title}`;
  }
  const download: Download = {
    id: randomUUID(),
    userId,
    listId: input.listId,
    section: input.section,
    itemId: input.id,
    ...(input.episodeId ? { episodeId: input.episodeId } : {}),
    title: item.name,
    ...(subtitle ? { subtitle } : {}),
    ...(item.poster ? { poster: item.poster } : {}),
    container: /^[a-z0-9]{2,5}$/i.test(container)
      ? container.toLowerCase()
      : "mp4",
    status: "queued",
    bytes: 0,
    createdAt: clock(),
  };
  all.push(download);
  await save();
  pump();
  return publicDownload(download);
}

export async function pauseDownload(userId: string, id: string) {
  const d = await owned(userId, id);
  if (d.status === "queued" || d.status === "downloading") {
    d.status = "paused";
    if (active?.id === id) active.controller.abort();
    await save();
  }
  return publicDownload(d);
}

export async function resumeDownload(userId: string, id: string) {
  const d = await owned(userId, id);
  if (d.status === "paused" || d.status === "failed") {
    d.status = "queued";
    d.error = undefined;
    await save();
    pump();
  }
  return publicDownload(d);
}

export async function pauseAll(userId: string) {
  for (const d of await load())
    if (
      d.userId === userId &&
      (d.status === "queued" || d.status === "downloading")
    ) {
      d.status = "paused";
      if (active?.id === d.id) active.controller.abort();
    }
  await save();
  return listDownloads(userId);
}

export async function removeDownload(userId: string, id: string) {
  const d = await owned(userId, id);
  if (active?.id === id) active.controller.abort();
  items = (await load()).filter((x) => x.id !== id);
  await save();
  await Promise.all(
    [partPath(d), filePath(d), posterPath(d)].map((p) =>
      rm(p, { force: true }),
    ),
  );
  return { deleted: true };
}

export async function downloadFile(userId: string, id: string) {
  const d = await owned(userId, id);
  if (d.status !== "done" || !existsSync(filePath(d)))
    throw new DomainError("not_found", { error: "Download não encontrado." });
  return { path: filePath(d), type: TYPES[d.container] ?? "video/mp4" };
}

export async function downloadPoster(userId: string, id: string) {
  const d = await owned(userId, id);
  if (!existsSync(posterPath(d)))
    throw new DomainError("not_found", { error: "Sem poster." });
  return posterPath(d);
}

async function savePoster(d: Download) {
  if (!d.poster || existsSync(posterPath(d))) return;
  try {
    const r = await safeFetch(d.poster, {
      timeout: 10_000,
      maxBytes: 4 * 1024 * 1024,
    });
    if (r.ok && /^image\//.test(r.headers.get("content-type") ?? ""))
      await writeFile(posterPath(d), Buffer.from(await r.arrayBuffer()));
  } catch {}
}

/** Downloads one file, continuing from the bytes already on disk. */
async function transfer(d: Download, signal: AbortSignal) {
  await mkdir(dir(), { recursive: true });
  if ((await freeBytes()) < MIN_FREE_BYTES)
    throw new Error("Não há espaço livre suficiente no disco.");
  void savePoster(d);
  // The file on disk is the truth: the index is only saved every few MB.
  const from = existsSync(partPath(d)) ? statSync(partPath(d)).size : 0;
  const response = await openUpstream(
    d,
    from ? { range: `bytes=${from}-` } : {},
    signal,
  );
  if (!response.ok || !response.body)
    throw new Error("O fornecedor não enviou o ficheiro.");
  // A server that ignores the range sends the whole file again.
  const resumed = from > 0 && response.status === 206;
  d.bytes = resumed ? from : 0;
  const length = Number(response.headers.get("content-length"));
  const range = response.headers.get("content-range")?.match(/\/(\d+)$/);
  d.total = range
    ? Number(range[1])
    : length > 0
      ? d.bytes + length
      : undefined;
  let lastSaved = d.bytes;
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      d.bytes += chunk.byteLength;
      if (d.bytes - lastSaved >= SAVE_EVERY) {
        lastSaved = d.bytes;
        void save();
      }
      controller.enqueue(chunk);
    },
  });
  await pipeline(
    Readable.fromWeb(response.body.pipeThrough(counter) as never),
    createWriteStream(partPath(d), { flags: resumed ? "a" : "w" }),
    { signal },
  );
  if (d.total !== undefined && d.bytes < d.total)
    throw new Error("A ligação caiu antes do fim.");
  await rename(partPath(d), filePath(d));
}

/** One download at a time, in the order they were asked for. */
export function pump(): Promise<void> {
  if (pumping) return pumping;
  pumping = (async () => {
    for (;;) {
      const next = (await load()).find((d) => d.status === "queued");
      if (!next) break;
      const controller = new AbortController();
      active = { id: next.id, controller };
      next.status = "downloading";
      await save();
      try {
        await transfer(next, controller.signal);
        next.status = "done";
        next.doneAt = clock();
        next.total = next.bytes;
      } catch (error) {
        // Paused or removed while running: the state is already set.
        if (!controller.signal.aborted) {
          next.status = "failed";
          next.error =
            error instanceof Error && error.message
              ? error.message.slice(0, 300)
              : "O download falhou.";
        } else if (next.status === "downloading" && !shuttingDown)
          next.status = "paused";
      } finally {
        active = undefined;
        await save();
      }
    }
  })().finally(() => {
    pumping = undefined;
  });
  return pumping;
}

/** Downloads cut by closing the app continue when it opens again. */
export async function startDownloads() {
  if (!downloadsEnabled()) return;
  for (const d of await load())
    if (d.status === "downloading") d.status = "queued";
  await save();
  void pump();
}

export function stopDownloads() {
  shuttingDown = true;
  active?.controller.abort();
}

/** Test-only: forgets the in-memory index so it is read from disk again. */
export function resetDownloads() {
  items = undefined;
  shuttingDown = false;
}
