import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "@ai-hero/sandcastle";
import type { AgentProvider } from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";
import {
  NATIVE_PROVIDERS,
  assertUsable,
  skipsHere,
} from "./helpers/nativeProviders.js";

// opencode's default talks to its background service on a fixed port. A native
// sandbox shares the host's network namespace but not its home, so the host's
// service holds the port and the sandbox cannot authenticate to it. `run()`
// must tell the provider it is in a native sandbox so it asks for a private
// server, and a managed-service failure there must name the cause.

const BWRAP = NATIVE_PROVIDERS.find((provider) => provider.name === "bwrap()");
if (BWRAP === undefined) {
  throw new Error("NATIVE_PROVIDERS has no bwrap() entry");
}

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    dirs
      .splice(0)
      .map(async (dir) => rm(dir, { recursive: true, force: true })),
  );
});

const repo = async (): Promise<string> => {
  const cwd = await mkdtemp(join(tmpdir(), "opencode-native-sandbox-"));
  dirs.push(cwd);
  execFileSync("git", ["init", "-b", "main"], { cwd, stdio: "ignore" });
  await writeFile(join(cwd, "README.md"), "# repo\n");
  execFileSync("git", ["add", "."], { cwd, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "baseline"], { cwd, stdio: "ignore" });
  return cwd;
};

/** An agent that records the sandbox it was asked to run in, then completes. */
const recordingAgent = (seen: {
  nativeSandbox?: boolean;
}): AgentProvider => ({
  name: "native-sandbox-fixture",
  env: {},
  captureSessions: false,
  buildPrintCommand: (options) => {
    seen.nativeSandbox = options.nativeSandbox;
    return { command: String.raw`printf '<promise>COMPLETE</promise>\n'` };
  },
  parseStreamLine: (line) => [{ type: "text", text: line }],
});

/** opencode failing the way it does when its managed service cannot bind. */
const failingOpencode: AgentProvider = {
  name: "opencode",
  env: {},
  captureSessions: false,
  buildPrintCommand: () => ({
    command: String.raw`printf 'Managed service port 49374 on 127.0.0.1 is already in use by another process.\n' >&2; exit 1`,
  }),
  parseStreamLine: () => [],
};

const runIn = async (agent: AgentProvider, cwd: string) =>
  run({
    agent,
    sandbox: BWRAP.make(),
    cwd,
    prompt: "Say hello",
    branchStrategy: { type: "head" },
    logging: { type: "file", path: join(cwd, "run.log") },
  });

describe.skipIf(skipsHere(BWRAP))("opencode in a native sandbox", () => {
  it("tells the provider it is sandboxed so it asks for a private server", async () => {
    assertUsable(BWRAP);
    const cwd = await repo();
    const seen: { nativeSandbox?: boolean } = {};

    await runIn(recordingAgent(seen), cwd);

    expect(seen.nativeSandbox).toBe(true);
  }, 60_000);

  it("leaves the shared background service in use on the host", async () => {
    assertUsable(BWRAP);
    const cwd = await repo();
    const seen: { nativeSandbox?: boolean } = {};

    await run({
      agent: recordingAgent(seen),
      sandbox: noSandbox(),
      cwd,
      prompt: "Say hello",
      logging: { type: "file", path: join(cwd, "run.log") },
    });

    expect(seen.nativeSandbox).toBe(false);
  }, 60_000);

  it("names the sandbox as the cause of a managed-service failure", async () => {
    assertUsable(BWRAP);
    const cwd = await repo();

    await expect(runIn(failingOpencode, cwd)).rejects.toThrow(
      /native sandbox/u,
    );
  }, 60_000);
});
