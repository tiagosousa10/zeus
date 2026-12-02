import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";

/** A local file served with byte ranges, so players can seek inside it. */
export async function fileResponse(
  path: string,
  type: string,
  rangeHeader?: string,
): Promise<Response> {
  const { size } = await stat(path);
  const range = rangeHeader?.match(/^bytes=(\d*)-(\d*)$/);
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
}
