import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "@ai-hero/sandcastle";
import type { AgentProvider, RunObserver } from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(
    dirs
      .splice(0)
      .map(async (dir) => rm(dir, { recursive: true, force: true })),
  );
});

const hasJj = spawnSync("jj", ["--version"], { stdio: "ignore" }).status === 0;

const repo = async (vcs: "git" | "jj"): Promise<string> => {
  const cwd = await mkdtemp(join(tmpdir(), "run-observers-"));
  dirs.push(cwd);
  const command = (file: string, args: string[]): void => {
    execFileSync(file, args, { cwd, stdio: "ignore" });
  };
  if (vcs === "jj") {
    command("jj", ["git", "init", "--no-colocate"]);
  } else {
    command("git", ["init", "-b", "main"]);
  }
  await writeFile(join(cwd, "README.md"), "# repo\n");
  if (vcs === "jj") {
    command("jj", ["commit", "-m", "baseline"]);
  } else {
    command("git", ["add", "."]);
    command("git", ["commit", "-m", "baseline"]);
  }
  return cwd;
};

const agent: AgentProvider = {
  name: "observer-fixture",
  env: {},
  captureSessions: false,
  buildPrintCommand: () => ({
    command: `printf 'observed\\n' > observed.txt && printf '<promise>COMPLETE</promise>\\n'`,
  }),
  parseStreamLine: (line) => [{ type: "text", text: line }],
};

const throwingObserver: RunObserver = {
  id: "throwing",
  onWorkspaceCreated: () => {
    throw new Error("workspace observer failed");
  },
  onIterationStarted: () => {
    throw new Error("started observer failed");
  },
  onIterationCompleted: async () => {
    throw new Error("completed failed");
  },
};

const recordingObserver = (events: string[]): RunObserver => ({
  id: "recording",
  onWorkspaceCreated: (workspace) => {
    events.push(`workspace:${workspace.name}`);
  },
  onIterationStarted: (event) => {
    events.push(`started:${event.iteration}`);
  },
  onIterationCompleted: (event) => {
    events.push(`completed:${event.iteration}`);
  },
});

describe("run observers", () => {
  it("notifies observers in iteration order and survives a throwing observer", async () => {
    const cwd = await repo("git");
    const events: string[] = [];

    const result = await run({
      agent,
      sandbox: noSandbox(),
      cwd,
      prompt: "Write the observed file",
      branchStrategy: { type: "head" },
      logging: { type: "file", path: join(cwd, "run.log") },
      observers: [throwingObserver, recordingObserver(events)],
    });

    expect(result.completionSignal).toBe("<promise>COMPLETE</promise>");
    expect(events).toStrictEqual(["started:1", "completed:1"]);
  }, 30_000);

  it.skipIf(!hasJj)(
    "reports the workspace before completing the iteration",
    async () => {
      const cwd = await repo("jj");
      const events: string[] = [];

      const result = await run({
        agent,
        sandbox: noSandbox(),
        cwd,
        prompt: "Write the observed file",
        vcs: "jj",
        branchStrategy: { type: "branch", branch: "agent/observers" },
        logging: { type: "file", path: join(cwd, "run.log") },
        observers: [throwingObserver, recordingObserver(events)],
      });

      expect(result.workspaceName).toBeDefined();
      expect(events[0]).toBe("started:1");
      expect(events[1]).toBe(`workspace:${result.workspaceName}`);
      expect(events[2]).toBe("completed:1");
    },
    30_000,
  );
});
