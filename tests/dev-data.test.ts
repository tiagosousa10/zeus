import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { seedDevelopmentData, seedSources } from "../scripts/dev-data";
const require = createRequire(import.meta.url);
const { developmentDataDir, installedDataDir } =
  require("../packages/local-config/index.cjs") as typeof import("../packages/local-config/index.cjs");

test("each checkout keeps its development data apart from the installed app", () => {
  assert.equal(developmentDataDir("/x"), join("/x", ".zeus", "dev-data"));
  assert.equal(
    developmentDataDir(),
    join(resolve(import.meta.dirname, ".."), ".zeus", "dev-data"),
  );
  assert.notEqual(developmentDataDir(), installedDataDir());
});

test("a new data folder copies the database, keys and caches only", () => {
  const base = mkdtempSync(join(tmpdir(), "zeus-dev-data-"));
  try {
    const empty = join(base, "empty");
    const source = join(base, "source");
    mkdirSync(empty);
    mkdirSync(join(source, "iptv-cache"), { recursive: true });
    mkdirSync(join(source, "Cache"));
    mkdirSync(join(source, "recordings"));
    for (const name of ["zeus.sqlite", "auth-secret", "iptv-cache/list.bin"])
      writeFileSync(join(source, name), name);
    writeFileSync(join(source, "Cache/data"), "chromium");
    writeFileSync(join(source, "recordings/a.ts"), "video");

    const target = join(base, "target");
    assert.equal(seedDevelopmentData(target, [empty, source]), source);
    assert.equal(
      readFileSync(join(target, "zeus.sqlite"), "utf8"),
      "zeus.sqlite",
    );
    assert.equal(
      readFileSync(join(target, "iptv-cache/list.bin"), "utf8"),
      "iptv-cache/list.bin",
    );
    assert.equal(existsSync(join(target, "Cache")), false);
    assert.equal(existsSync(join(target, "recordings")), false);

    writeFileSync(join(source, "zeus.sqlite"), "newer");
    assert.equal(
      seedDevelopmentData(target, [source]),
      null,
      "never overwrites",
    );
    assert.equal(
      readFileSync(join(target, "zeus.sqlite"), "utf8"),
      "zeus.sqlite",
    );
    assert.equal(seedDevelopmentData(join(base, "none"), [empty]), null);
    assert.equal(existsSync(join(base, "none")), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("a worktree starts from the main checkout, the main checkout from the app", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "zeus-dev-git-")));
  try {
    const main = join(base, "main");
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: main, stdio: "ignore" });
    mkdirSync(main);
    git("init", "-q");
    git(
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "init",
    );
    git("worktree", "add", "-q", join(base, "task"));
    assert.deepEqual(seedSources(main), [installedDataDir()]);
    assert.deepEqual(seedSources(join(base, "task")), [
      developmentDataDir(main),
      installedDataDir(),
    ]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
