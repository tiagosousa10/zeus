import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rm, statfs } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../db/client.js";
import { recording } from "../../db/schema.js";
import { config } from "../../lib/config.js";
import { DomainError } from "../../lib/domain-error.js";
import { safeStream } from "../../lib/safe-fetch.js";
import { findList } from "../iptv/services/lists.js";
import { getAccount, getCatalog } from "../iptv/services/cache.js";
import { upstreamFor } from "../iptv/services/account.js";
import { visibleItem } from "../iptv/models/views.js";
import { captureStream, finalizeRecording } from "./recorder.js";

/** Longest single recording: a long match with extra time, or a film. */
const MAX_LENGTH = 8 * 3600_000;
const TICK = 15_000;
/** Pending (scheduled or running) recordings one member may keep. */
const MAX_PENDING = 20;
/** Recording stops before the disk gets this full. */
const MIN_FREE_BYTES = 2 * 1024 ** 3;

export const recordingInput = z
  .object({
    listId: z.string().min(1).max(200),
    channelId: z.string().min(1).max(200),
    channelName: z.string().min(1).max(200),
    logo: z.string().max(2000).optional(),
    title: z.string().min(1).max(300),
    start: z.number().int().positive(),
    end: z.number().int().positive(),
  })
  .refine((r) => r.end > r.start && r.end - r.start <= MAX_LENGTH, {
    message: "Duração de gravação inválida.",
  });

type Row = typeof recording.$inferSelect;
type Opener = (
  userId: string,
  listId: string,
  channelId: string,
) => Promise<(signal: AbortSignal) => Promise<Response>>;

const dir = () => join(config.dataDir, "recordings");
const fileBase = (row: Pick<Row, "userId" | "id">) =>
  join(dir(), row.userId, row.id);
const active = new Map<string, AbortController>();
const runs = new Map<string, Promise<void>>();
let clock = () => Date.now();
let timer: ReturnType<typeof setInterval> | undefined;

/** The provider stream of a channel, always MPEG-TS so it can be appended to disk. */
let openChannel: Opener = async (userId, listId, channelId) => {
  const found = await findList(userId, listId);
  if (!found) throw new Error("A lista IPTV já não existe.");
  const catalog = await getCatalog(userId, found.list);
  if (!visibleItem(catalog, found.prefs, "live", channelId))
    throw new Error("O canal já não está disponível.");
  const account = await getAccount(userId, found.list);
  const upstream = upstreamFor(found.list, catalog, undefined, account, {
    section: "live",
    id: channelId,
    compatibility: true,
  });
  if (!upstream || upstream.kind !== "ts")
    throw new Error(
      "Este canal só existe em HLS; a gravação precisa de MPEG-TS.",
    );
  return (signal) => safeStream(upstream.url, { signal, timeout: 20_000 });
};

export function setRecordingTestHooks(hooks: {
  open?: Opener;
  now?: () => number;
}) {
  if (hooks.open) openChannel = hooks.open;
  if (hooks.now) clock = hooks.now;
}

export function publicRecording(row: Row) {
  return {
    id: row.id,
    listId: row.listId,
    channelId: row.channelId,
    channelName: row.channelName,
    logo: row.logo ?? undefined,
    title: row.title,
    start: row.startAt.getTime(),
    end: row.endAt.getTime(),
    status: row.status as "scheduled" | "recording" | "completed" | "failed",
    size: row.sizeBytes,
    error: row.error ?? undefined,
  };
}

const notFound = () => {
  throw new DomainError("not_found", { error: "Gravação não encontrada." });
};

export async function listRecordings(userId: string) {
  const rows = await db
    .select()
    .from(recording)
    .where(eq(recording.userId, userId));
  return rows
    .sort((a, b) => b.startAt.getTime() - a.startAt.getTime())
    .map(publicRecording);
}

export async function createRecording(
  userId: string,
  input: z.infer<typeof recordingInput>,
) {
  const now = clock();
  if (input.end <= now)
    throw new DomainError("invalid", {
      error: "Este programa já terminou; usa Ver de novo.",
    });
  const found = await findList(userId, input.listId);
  if (!found)
    throw new DomainError("not_found", { error: "Lista IPTV não encontrada." });
  const pending = await db
    .select()
    .from(recording)
    .where(
      and(
        eq(recording.userId, userId),
        inArray(recording.status, ["scheduled", "recording"]),
      ),
    );
  if (pending.length >= MAX_PENDING)
    throw new DomainError("conflict", {
      error: `Podes ter até ${MAX_PENDING} gravações por fazer.`,
    });
  const overlapping = pending.some(
    (r) =>
      r.listId === input.listId &&
      r.channelId === input.channelId &&
      r.startAt.getTime() < input.end &&
      r.endAt.getTime() > Math.max(input.start, now),
  );
  if (overlapping)
    throw new DomainError("conflict", {
      error: "Já existe uma gravação deste canal neste horário.",
    });
  const row: Row = {
    id: randomUUID(),
    userId,
    listId: input.listId,
    channelId: input.channelId,
    channelName: input.channelName,
    logo: input.logo ?? null,
    title: input.title,
    startAt: new Date(Math.max(input.start, now)),
    endAt: new Date(input.end),
    status: "scheduled",
    sizeBytes: 0,
    error: null,
    createdAt: new Date(now),
  };
  await db.insert(recording).values(row);
  // One connection lists cannot watch and record at the same time.
  const account = await getAccount(userId, found.list).catch(() => undefined);
  void tick().catch(() => {});
  return {
    recording: publicRecording(row),
    ...(account?.maxConnections === 1
      ? {
          warning:
            "A tua lista só permite uma ligação: enquanto grava, o leitor pode não conseguir ver outro canal.",
        }
      : {}),
  };
}

async function owned(userId: string, id: string) {
  const [row] = await db
    .select()
    .from(recording)
    .where(and(eq(recording.id, id), eq(recording.userId, userId)));
  return row ?? notFound();
}

/** Stops a recording in progress, or cancels one that has not started. */
export async function stopRecording(userId: string, id: string) {
  const row = await owned(userId, id);
  if (row.status === "scheduled") {
    await db.delete(recording).where(eq(recording.id, id));
    return { cancelled: true };
  }
  active.get(id)?.abort();
  return { stopped: true };
}

export async function deleteRecording(userId: string, id: string) {
  const row = await owned(userId, id);
  active.get(id)?.abort();
  // The capture and its conversion finish first, so no file is left behind.
  await runs.get(id);
  await db.delete(recording).where(eq(recording.id, id));
  await Promise.all(
    [".ts", ".mp4"].map((ext) => rm(fileBase(row) + ext, { force: true })),
  );
  return { deleted: true };
}

export async function recordingFile(userId: string, id: string) {
  const row = await owned(userId, id);
  if (row.status !== "completed") notFound();
  for (const [ext, type] of [
    [".mp4", "video/mp4"],
    [".ts", "video/mp2t"],
  ] as const)
    if (existsSync(fileBase(row) + ext))
      return { path: fileBase(row) + ext, type };
  return notFound();
}

async function update(id: string, values: Partial<Row>) {
  await db.update(recording).set(values).where(eq(recording.id, id));
}

async function freeBytes() {
  try {
    const stats = await statfs(dir());
    return stats.bavail * stats.bsize;
  } catch {
    return Infinity;
  }
}

function run(row: Row) {
  const controller = new AbortController();
  active.set(row.id, controller);
  const promise = capture(row, controller).finally(() => {
    active.delete(row.id);
    runs.delete(row.id);
  });
  runs.set(row.id, promise);
  return promise;
}

async function capture(row: Row, controller: AbortController) {
  const base = fileBase(row);
  let lastSaved = 0;
  let lastDiskCheck = 0;
  let diskFull = false;
  try {
    await update(row.id, { status: "recording", error: null });
    await mkdir(join(dir(), row.userId), { recursive: true });
    if ((await freeBytes()) < MIN_FREE_BYTES)
      throw new Error("Não há espaço livre suficiente no disco para gravar.");
    const open = await openChannel(row.userId, row.listId, row.channelId);
    const { bytes, complete } = await captureStream({
      open,
      file: base + ".ts",
      until: row.endAt.getTime(),
      signal: controller.signal,
      now: clock,
      onBytes: (size) => {
        if (size - lastSaved >= 4 * 1024 * 1024) {
          lastSaved = size;
          void update(row.id, { sizeBytes: size }).catch(() => {});
        }
        if (size - lastDiskCheck >= 256 * 1024 * 1024) {
          lastDiskCheck = size;
          void freeBytes().then((free) => {
            if (free < MIN_FREE_BYTES) {
              diskFull = true;
              controller.abort();
            }
          });
        }
      },
    });
    if (!bytes) throw new Error("O fornecedor não enviou vídeo.");
    const { size } = await finalizeRecording(base + ".ts", base + ".mp4");
    await update(row.id, {
      status: "completed",
      sizeBytes: size,
      error: diskFull
        ? "Parada: o disco ficou quase cheio."
        : complete
          ? null
          : "Incompleta: o fornecedor interrompeu a emissão.",
    });
  } catch (error) {
    await update(row.id, {
      status: "failed",
      error:
        error instanceof Error && error.message
          ? error.message.slice(0, 300)
          : "A gravação falhou.",
    }).catch(() => {});
  }
}

/** Starts recordings whose time has come; each runs until its end time. */
export async function tick() {
  const due = await db
    .select()
    .from(recording)
    .where(
      and(
        eq(recording.status, "scheduled"),
        lte(recording.startAt, new Date(clock())),
      ),
    );
  for (const row of due) if (!runs.has(row.id)) void run(row);
  return due.length;
}

/** Recordings cut short by a restart keep what they captured. */
async function recoverInterrupted() {
  const stale = await db
    .select()
    .from(recording)
    .where(inArray(recording.status, ["recording"]));
  for (const row of stale) {
    if (runs.has(row.id)) continue;
    const base = fileBase(row);
    // One broken recording must not keep the scheduler from starting.
    try {
      if (existsSync(base + ".ts")) {
        const { size } = await finalizeRecording(base + ".ts", base + ".mp4");
        await update(row.id, {
          status: "completed",
          sizeBytes: size,
          error: "Interrompida: a Zeus foi fechada durante a gravação.",
        });
      } else
        await update(row.id, {
          status: "failed",
          error: "A Zeus foi fechada antes de a gravação começar.",
        });
    } catch {
      await update(row.id, {
        status: "failed",
        error: "Não foi possível recuperar a gravação.",
      }).catch(() => {});
    }
  }
}

export async function startRecordings() {
  await recoverInterrupted();
  await tick();
  timer = setInterval(() => void tick().catch(() => {}), TICK);
  timer.unref?.();
}

export function stopRecordings() {
  clearInterval(timer);
  for (const controller of active.values()) controller.abort();
}
