import { readFile } from "node:fs/promises";
import { Hono, type Context } from "hono";
import { requireMember } from "../auth/middleware.js";
import { fileResponse } from "../../lib/file-response.js";
import * as service from "./service.js";

export const downloadRoutes = new Hono();
downloadRoutes.use("*", requireMember);
const member = (c: Context) => c.get("member").id as string;

downloadRoutes.get("/", async (c) =>
  service.downloadsEnabled()
    ? c.json(await service.listDownloads(member(c)))
    : c.json({ enabled: false, items: [] }),
);
downloadRoutes.post("/", async (c) => {
  const input = service.downloadInput.safeParse(
    await c.req.json().catch(() => null),
  );
  if (
    !input.success ||
    (input.data.section === "series") !== !!input.data.episodeId
  )
    return c.json({ error: "Pedido inválido." }, 400);
  return c.json(await service.addDownload(member(c), input.data), 201);
});
downloadRoutes.post("/pause-all", async (c) =>
  c.json(await service.pauseAll(member(c))),
);
downloadRoutes.post("/:id/pause", async (c) =>
  c.json(await service.pauseDownload(member(c), c.req.param("id"))),
);
downloadRoutes.post("/:id/resume", async (c) =>
  c.json(await service.resumeDownload(member(c), c.req.param("id"))),
);
downloadRoutes.delete("/:id", async (c) =>
  c.json(await service.removeDownload(member(c), c.req.param("id"))),
);
downloadRoutes.get("/:id/file", async (c) => {
  const { path, type } = await service.downloadFile(
    member(c),
    c.req.param("id"),
  );
  return fileResponse(path, type, c.req.header("range"));
});
downloadRoutes.get("/:id/poster", async (c) =>
  c.body(
    await readFile(await service.downloadPoster(member(c), c.req.param("id"))),
    200,
    { "content-type": "image/jpeg", "cache-control": "private, max-age=86400" },
  ),
);
