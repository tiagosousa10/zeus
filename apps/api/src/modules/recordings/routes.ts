import { Hono, type Context } from "hono";
import { requireMember } from "../auth/middleware.js";
import * as service from "./service.js";
import { fileResponse } from "../../lib/file-response.js";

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
  return fileResponse(path, type, c.req.header("range"));
});
