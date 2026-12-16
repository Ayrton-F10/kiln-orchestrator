import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "@kiln/engine";
import type { AgentProvider } from "@kiln/engine";

import { noSandbox } from "@kiln/engine/sandboxes/no-sandbox";

// An agent that signals completion and then exits non-zero has finished its
// work. The exit code is reported; the work is kept. See issue #92.

const errorMessage = (value: unknown): string => {
  if (!(value instanceof Error)) {
    throw new TypeError(`expected an Error, got ${String(value)}`);
  }
  return value.message;
};

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(
    dirs
      .splice(0)
      .map(async (dir) => rm(dir, { recursive: true, force: true })),
  );
});

const repo = async (): Promise<string> => {
  const cwd = await mkdtemp(join(tmpdir(), "completion-signal-exit-"));
  dirs.push(cwd);
  execFileSync("git", ["init", "-b", "main"], { cwd, stdio: "ignore" });
  await writeFile(join(cwd, "README.md"), "# repo\n");
  execFileSync("git", ["add", "."], { cwd, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "baseline"], { cwd, stdio: "ignore" });
  return cwd;
};

/** Signals completion, does its work, then exits 1. */
const signallingAgent: AgentProvider = {
  name: "signalling-fixture",
  env: {},
  captureSessions: false,
  buildPrintCommand: () => ({
    command: `node -e 'require("node:fs").writeFileSync("work.txt", "work\\n"); process.stdout.write("<promise>COMPLETE</promise>\\n"); process.exitCode = 1;'`,
  }),
  parseStreamLine: (line) => [{ type: "text", text: line }],
};

/** Prints a summary of what it did, then exits 1 without the signal. */
const summaryOnlyAgent: AgentProvider = {
  name: "summary-fixture",
  env: {},
  captureSessions: false,
  buildPrintCommand: () => ({
    command: `node -e 'process.stdout.write("I finished the deliverable and its tests pass.\\n"); process.exitCode = 1;'`,
  }),
  parseStreamLine: (line) => [{ type: "result", result: line }],
};

describe("a completion signal outranks the exit code", () => {
  it("completes the run and keeps the work when the agent exits 1", async () => {
    const cwd = await repo();

    const result = await run({
      agent: signallingAgent,
      sandbox: noSandbox(),
      cwd,
      prompt: "Do the work",
      branchStrategy: { type: "head" },
      logging: { type: "file", path: join(cwd, "run.log") },
    });

    expect(result.completionSignal).toBe("<promise>COMPLETE</promise>");
    // The work the agent did is still there: a non-zero exit after the
    // signal does not discard it.
    await expect(readFile(join(cwd, "work.txt"), "utf8")).resolves.toBe(
      "work\n",
    );
  }, 30_000);

  it("does not quote the agent's summary as the failure reason", async () => {
    const cwd = await repo();

    const failure = await run({
      agent: summaryOnlyAgent,
      sandbox: noSandbox(),
      cwd,
      prompt: "Do the work",
      branchStrategy: { type: "head" },
      logging: { type: "file", path: join(cwd, "run.log") },
    }).catch((error: unknown) => error);

    const message = errorMessage(failure);
    // The exit code is the failure; the agent's own prose is not.
    expect(message).toContain(
      "summary-fixture exited with code 1 without signalling completion",
    );
    expect(message).toContain("It reported no error");
    expect(message).not.toContain("I finished the deliverable");
  }, 30_000);
});
