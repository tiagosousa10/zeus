import type { Context } from "hono";
import * as service from "./subtitle-service.js";
import { listSubtitlesInput } from "./models.js";

export const listSubtitles = async (c: Context) => {
  const input = listSubtitlesInput.parse(c.req.query());
  return c.json(await service.listSubtitles(c.get("member").id, input));
};
import { subtitleFileInput } from "./models.js";

export const subtitleFile = async (c: Context) => {
  const input = subtitleFileInput.parse(c.req.query());
  return c.body(await service.subtitleFile(input), 200, {
    "content-type": "text/vtt; charset=utf-8",
    "cache-control": "private, max-age=86400",
  });
};
import { onlineFileInput, onlineSearchInput } from "./models.js";
import { onlineFile, searchOnline } from "./opensubtitles.js";

export const searchOnlineSubtitles = async (c: Context) => {
  const input = onlineSearchInput.safeParse(c.req.query());
  if (!input.success) return c.json({ error: "Pedido inválido." }, 400);
  const { languages, ...query } = input.data;
  return c.json(
    await searchOnline(c.get("member").id, {
      ...query,
      languages: languages.split(","),
    }),
  );
};

export const onlineSubtitleFile = async (c: Context) => {
  const input = onlineFileInput.safeParse({ fileId: c.req.param("fileId") });
  if (!input.success) return c.json({ error: "Pedido inválido." }, 400);
  const file = await onlineFile(c.get("member").id, input.data.fileId);
  return c.body(file.vtt, 200, {
    "content-type": "text/vtt; charset=utf-8",
    "cache-control": "private, max-age=86400",
    ...(file.remaining !== undefined
      ? { "x-subtitles-remaining": String(file.remaining) }
      : {}),
  });
};
