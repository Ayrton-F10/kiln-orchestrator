import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSandbox } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
import {
  NATIVE_PROVIDERS,
  assertUsable,
  skipsHere,
} from "./helpers/nativeProviders.js";

// bwrap()'s package caches: the host's caches, shared with the sandbox, so
// an install reuses what the host already has.

// Gated like the containment suite: skipped off Linux and where bwrap is
// missing, but a missing bwrap fails when CI is set.
const BWRAP = NATIVE_PROVIDERS.find((p) => p.name === "bwrap()");
if (BWRAP === undefined) {
  throw new Error("NATIVE_PROVIDERS has no bwrap() entry");
}

describe.skipIf(skipsHere(BWRAP))("bwrap() package caches", () => {
  beforeAll(() => {
    assertUsable(BWRAP);
  });

  let repo = "";
  let scratch = "";
  let home = "";
  let originalHome: string | undefined;

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), "e2e-bwrap-caches-"));
    scratch = mkdtempSync(path.join(tmpdir(), "e2e-bwrap-caches-scratch-"));
    home = path.join(scratch, "home", "dev");
    mkdirSync(home, { recursive: true });
    originalHome = process.env["HOME"];
    process.env["HOME"] = home;
    execFileSync("git", ["init", "-b", "main"], { cwd: repo, stdio: "ignore" });
    writeFileSync(path.join(repo, "README.md"), "# repo\n");
    execFileSync("git", ["add", "."], { cwd: repo, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "init"], {
      cwd: repo,
      stdio: "ignore",
    });
  });

  afterEach(() => {
    process.env["HOME"] = originalHome;
    rmSync(repo, { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
  });

  it("shares the host's cache with the sandbox, at $HOME", async () => {
    const cache = path.join(home, ".npm");
    mkdirSync(cache);
    writeFileSync(path.join(cache, "marker.txt"), "host cache\n");

    await using sandbox = await createSandbox({
      branch: "work",
      sandbox: bwrap({ packageCaches: [cache] }),
      cwd: repo,
    });
    const read = await sandbox.exec("cat $HOME/.npm/marker.txt");
    const write = await sandbox.exec("echo written > $HOME/.npm/entry.txt");

    expect(read).toMatchObject({ exitCode: 0, stdout: "host cache\n" });
    expect(write.exitCode).toBe(0);
    // The write landed in the host's cache: the cache is shared, not copied.
    await expect(
      import("node:fs").then((fs) =>
        fs.readFileSync(path.join(cache, "entry.txt"), "utf8"),
      ),
    ).resolves.toBe("written\n");
  }, 30_000);

  it("detects the cache from the project's manifests", async () => {
    const cache = path.join(home, ".npm");
    mkdirSync(cache);
    writeFileSync(path.join(repo, "package.json"), "{}\n");
    writeFileSync(path.join(cache, "marker.txt"), "host cache\n");

    await using sandbox = await createSandbox({
      branch: "work",
      sandbox: bwrap({ packageCaches: true }),
      cwd: repo,
    });
    const read = await sandbox.exec("cat $HOME/.npm/marker.txt");

    expect(read).toMatchObject({ exitCode: 0, stdout: "host cache\n" });
  }, 30_000);

  it("mounts nothing when the setting is false", async () => {
    const cache = path.join(home, ".npm");
    mkdirSync(cache);
    writeFileSync(path.join(cache, "marker.txt"), "host cache\n");

    await using sandbox = await createSandbox({
      branch: "work",
      sandbox: bwrap({ packageCaches: false }),
      cwd: repo,
    });
    const read = await sandbox.exec("cat $HOME/.npm/marker.txt");
    const atHostPath = await sandbox.exec(
      `cat ${path.join(cache, "marker.txt")}`,
    );

    expect(read.exitCode).not.toBe(0);
    expect(atHostPath.exitCode).not.toBe(0);
  }, 30_000);

  it("shares the project's configured caches, unless the provider says otherwise", async () => {
    const cache = path.join(home, ".npm");
    mkdirSync(cache);
    writeFileSync(path.join(cache, "marker.txt"), "host cache\n");
    writeFileSync(path.join(repo, "package.json"), "{}\n");
    mkdirSync(path.join(repo, ".sandcastle"), { recursive: true });
    writeFileSync(
      path.join(repo, ".sandcastle", "config.json"),
      JSON.stringify({ packageCaches: true }),
    );

    await using configured = await createSandbox({
      branch: "work",
      sandbox: bwrap(),
      cwd: repo,
    });
    const shared = await configured.exec("cat $HOME/.npm/marker.txt");

    await using overridden = await createSandbox({
      branch: "work",
      sandbox: bwrap({ packageCaches: false }),
      cwd: repo,
    });
    const notShared = await overridden.exec("cat $HOME/.npm/marker.txt");

    expect(shared).toMatchObject({ exitCode: 0, stdout: "host cache\n" });
    expect(notShared.exitCode).not.toBe(0);
  }, 30_000);
});
