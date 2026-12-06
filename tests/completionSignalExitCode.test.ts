import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "@ai-hero/sandcastle";
import type { AgentProvider } from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";

// An agent that signals completion and then exits non-zero has finished its
// work. The exit code is reported; the work is kept. See issue #92.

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
    command: `printf 'work\\n' > work.txt && printf '<promise>COMPLETE</promise>\\n' && exit 1`,
  }),
  parseStreamLine: (line) => [{ type: "text", text: line }],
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
});
