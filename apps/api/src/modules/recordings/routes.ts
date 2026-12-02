import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { Hono, type Context } from "hono";
import { requireMember } from "../auth/middleware.js";
import * as service from "./service.js";

export const recordingRoutes = new Hono();
recordingRoutes.use("*", requireMember);
const member = (c: Context) => c.get("member").id as string;

recordingRoutes.get("/", async (c) =>
  c.json(await service.listRecordings(member(c))),
);
recordingRoutes.post("/", async (c) => {
  const input = service.recordingInput.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!input.success) return c.json({ error: "Pedido inválido." }, 400);
  return c.json(await service.createRecording(member(c), input.data), 201);
});
recordingRoutes.post("/:id/stop", async (c) =>
  c.json(await service.stopRecording(member(c), c.req.param("id"))),
);
recordingRoutes.delete("/:id", async (c) =>
  c.json(await service.deleteRecording(member(c), c.req.param("id"))),
);
// Served with byte ranges so the player can seek inside the file.
recordingRoutes.get("/:id/file", async (c) => {
  const { path, type } = await service.recordingFile(
    member(c),
    c.req.param("id"),
  );
  const { size } = await stat(path);
  const range = c.req.header("range")?.match(/^bytes=(\d*)-(\d*)$/);
  // "bytes=-500" asks for the last 500 bytes.
  const suffix = range && !range[1] && range[2] ? Number(range[2]) : undefined;
  const start =
    suffix !== undefined
      ? Math.max(0, size - suffix)
      : range?.[1]
        ? Number(range[1])
        : 0;
  const end =
    suffix === undefined && range?.[2]
      ? Math.min(Number(range[2]), size - 1)
      : size - 1;
  if (range && (start >= size || start > end))
    return new Response(null, {
      status: 416,
      headers: { "content-range": `bytes */${size}` },
    });
  const body = Readable.toWeb(
    createReadStream(path, { start, end }),
  ) as ReadableStream;
  return new Response(body, {
    status: range ? 206 : 200,
    headers: {
      "content-type": type,
      "content-length": String(end - start + 1),
      "accept-ranges": "bytes",
      "cache-control": "private, no-store",
      ...(range ? { "content-range": `bytes ${start}-${end}/${size}` } : {}),
    },
  });
});
