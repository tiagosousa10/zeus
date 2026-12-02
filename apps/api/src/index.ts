import { closeDatabase } from "./db/client.js";
import { clearSessions } from "./modules/iptv/services/sessions.js";
import {
  startRecordings,
  stopRecordings,
} from "./modules/recordings/service.js";
import { startDownloads, stopDownloads } from "./modules/downloads/service.js";
import { serve } from "@hono/node-server";
import { app } from "./app.js";
import { serveStatic } from "@hono/node-server/serve-static";
if (process.env.ZEUS_WEB_DIST) {
  const root = process.env.ZEUS_WEB_DIST;
  app.get("/api/*", (c) => c.json({ error: "Endpoint não encontrado." }, 404));
  app.use("/*", serveStatic({ root }));
  app.get("*", serveStatic({ path: root + "/index.html" }));
}

const server = serve(
  {
    fetch: app.fetch,
    port: Number(process.env.PORT || 4310),
    hostname: "127.0.0.1",
  },
  (info) => {
    console.log(`Zeus API: http://127.0.0.1:${info.port}`);
    (process as any).parentPort?.postMessage({ ready: true, port: info.port });
  },
);
void startRecordings().catch((error) =>
  console.error("Gravações indisponíveis:", error),
);
void startDownloads().catch((error) =>
  console.error("Downloads indisponíveis:", error),
);

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  clearSessions();
  stopRecordings();
  stopDownloads();
  server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await closeDatabase();
  process.exit(0);
}
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => void shutdown());
(process as any).parentPort?.on("message", (event: { data: unknown }) => {
  if (event.data === "stop") void shutdown();
});
