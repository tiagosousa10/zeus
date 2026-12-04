import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { seedDevelopmentData, seedSources } from "./dev-data";
const require = createRequire(import.meta.url);
async function main() {
  process.env.ZEUS_DEVELOPMENT = "1";
  if (!process.env.ZEUS_DATA_DIR) {
    const root = join(import.meta.dirname, "..");
    const {
      developmentDataDir,
    } = require("../packages/local-config/index.cjs");
    const source = seedDevelopmentData(
      developmentDataDir(root),
      seedSources(root),
    );
    if (source) console.log(`Dados de desenvolvimento copiados de ${source}.`);
  }
  require("../apps/desktop/src/local-config.cjs").ensureLocalConfig();
  const children: ChildProcess[] = [];
  function run(cmd: string, args: string[]) {
    const p = spawn(cmd, args, { stdio: "inherit" });
    children.push(p);
    p.on("exit", (code) => {
      if (code) console.error(`${cmd} terminou com código ${code}`);
    });
  }
  run(process.execPath, [
    "--env-file-if-exists=.env",
    "--import",
    "tsx",
    "apps/api/src/index.ts",
  ]);
  try {
    await fetch("http://127.0.0.1:11471/status", {
      signal: AbortSignal.timeout(1000),
    });
    console.log("Motor local já disponível.");
  } catch {
    run(process.execPath, ["apps/desktop/scripts/motor.cjs"]);
  }
  run(process.execPath, [
    "node_modules/vite/bin/vite.js",
    "--config",
    "apps/web/vite.config.ts",
  ]);
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.on(signal, () => {
      children.forEach((p) => p.kill(signal));
      process.exit(0);
    });
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
