import { cpSync, existsSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const {
  developmentDataDir,
  installedDataDir,
}: typeof import("../packages/local-config/index.cjs") = require("../packages/local-config/index.cjs");

// The database, keys and caches; never Chromium caches, recordings or downloads.
const SEEDED = [
  "zeus.sqlite",
  "zeus.sqlite-wal",
  "zeus.sqlite-shm",
  "auth-secret",
  "encryption-key",
  "motor-token",
  "iptv-cache",
  "subtitles",
];

/** A new worktree starts from the main checkout's data, the main checkout from the installed app's. */
export function seedSources(root: string) {
  const main = dirname(
    execFileSync(
      "git",
      ["-C", root, "rev-parse", "--path-format=absolute", "--git-common-dir"],
      { encoding: "utf8" },
    ).trim(),
  );
  return resolve(main) === resolve(root)
    ? [installedDataDir()]
    : [developmentDataDir(main), installedDataDir()];
}

/** Copies the first source with a database into an empty target; returns it, or null. */
export function seedDevelopmentData(target: string, sources: string[]) {
  if (existsSync(target)) return null;
  const source = sources.find((dir) => existsSync(join(dir, "zeus.sqlite")));
  if (!source) return null;
  mkdirSync(target, { recursive: true, mode: 0o700 });
  for (const name of SEEDED)
    if (existsSync(join(source, name)))
      cpSync(join(source, name), join(target, name), { recursive: true });
  return source;
}
