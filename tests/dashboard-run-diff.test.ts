import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, assert, expect, test } from "vitest";
import { startDashboard } from "@f10-io/kiln";
import { createSandbox } from "@f10-io/sandcastle";
import type { AgentProvider } from "@f10-io/sandcastle";

import { noSandbox } from "@f10-io/sandcastle/sandboxes/no-sandbox";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(
    dirs
      .splice(0)
      .map(async (dir) => rm(dir, { recursive: true, force: true })),
  );
});

const hasJj = spawnSync("jj", ["--version"], { stdio: "ignore" }).status === 0;

const patchContaining = (text: string): unknown =>
  expect.stringContaining(text);

const patchOf = (value: unknown): string => {
  if (typeof value !== "object" || value === null || !("patch" in value)) {
    throw new TypeError("expected a saved diff with a patch");
  }
  const { patch } = value;
  if (typeof patch !== "string") {
    throw new TypeError("expected the saved diff patch to be a string");
  }
  return patch;
};

const repo = async (vcs: "git" | "jj"): Promise<string> => {
  const cwd = await mkdtemp(join(tmpdir(), "dashboard-run-diff-"));
  dirs.push(cwd);
  const run = (file: string, args: string[]): void => {
    execFileSync(file, args, { cwd, stdio: "ignore" });
  };
  if (vcs === "jj") {
    run("jj", ["git", "init", "--colocate"]);
  } else {
    run("git", ["init", "-b", "main"]);
  }
  await writeFile(join(cwd, "restore.txt"), "original\n");
  await writeFile(join(cwd, "remove.txt"), "remove me\n");
  if (vcs === "jj") {
    run("jj", ["commit", "-m", "baseline"]);
  } else {
    run("git", ["add", "."]);
    run("git", ["commit", "-m", "baseline"]);
  }
  return cwd;
};

const agent = (command: string): AgentProvider => ({
  name: "diff-fixture",
  env: {},
  captureSessions: false,
  buildPrintCommand: () => ({ command }),
  parseStreamLine: (line) => [{ type: "text", text: line }],
});

const recorded = async (base: string, runId: string): Promise<unknown> => {
  const response = await fetch(
    new URL(`/api/runs/${encodeURIComponent(runId)}/diff?scope=run`, base),
  );
  expect(response.status).toBe(200);
  return response.json();
};

const updatesCombinedDiff = async (vcs: "git" | "jj"): Promise<void> => {
  const cwd = await repo(vcs);
  const gateDir = await mkdtemp(join(tmpdir(), "dashboard-diff-gate-"));
  dirs.push(gateDir);
  const gate = join(gateDir, "continue");
  const dashboard = await startDashboard({ cwd, vcs });
  const commit = vcs === "git" ? "git add -A && git commit -qm iteration" : ":";
  const running = dashboard.trackRun({
    cwd,
    vcs,
    sandbox: noSandbox(),
    branchStrategy: { type: "merge-to-head" },
    maxIterations: 2,
    prompt: "Make the fixture changes",
    agent: agent(`set -e
if test -f kept.txt; then
  for i in $(seq 1 300); do
    test -f ${JSON.stringify(gate)} && break
    sleep 0.05
  done
  printf 'second\\n' > kept.txt
  printf 'original\\n' > restore.txt
  ${commit}
  printf '<promise>COMPLETE</promise>\\n'
else
  printf 'first\\n' > kept.txt
  printf 'temporary\\n' > restore.txt
  rm remove.txt
  ${commit}
fi`),
  });
  let runId = "";
  try {
    await expect
      .poll(
        () => {
          const [run] = dashboard.runs.values();
          return run?.recordedDiff?.status;
        },
        { timeout: 10_000 },
      )
      .toBe("ready");
    const [run] = dashboard.runs.values();
    assert(run);
    ({ runId } = run);
    expect(run.status).toBe("running");
    await expect(recorded(dashboard.url, runId)).resolves.toMatchObject({
      status: "ready",
      patch: patchContaining("+temporary"),
    });
  } finally {
    await writeFile(gate, "");
    try {
      await running;
    } finally {
      await dashboard.close();
    }
  }
  const restarted = await startDashboard({ cwd, vcs });
  try {
    const diff = await recorded(restarted.url, runId);
    expect(diff).toMatchObject({
      status: "ready",
      patch: patchContaining("+second"),
    });
    const patch = patchOf(diff);
    expect(patch).toContain("-remove me");
    expect(patch).not.toContain("restore.txt");
    expect(patch).not.toContain("+first");
  } finally {
    await restarted.close();
  }
};

const skipOnWindows = process.platform === "win32";
const skipWithoutJj = skipOnWindows || !hasJj;

test.skipIf(skipOnWindows)(
  "updates the combined git diff after each iteration and restores it from history",
  async () => {
    await expect(updatesCombinedDiff("git")).resolves.toBeUndefined();
  },
  25_000,
);

test.skipIf(skipWithoutJj)(
  "updates the combined jj diff after each iteration and restores it from history",
  async () => {
    await expect(updatesCombinedDiff("jj")).resolves.toBeUndefined();
  },
  25_000,
);

test.skipIf(skipOnWindows)(
  "isolates phase and rerun baselines and caps saved patches",
  async () => {
    const cwd = await repo("git");
    const dashboard = await startDashboard({ cwd, vcs: "git" });
    const sandbox = await createSandbox({
      cwd,
      branch: "diff-fixture",
      sandbox: noSandbox(),
    });
    const commit = String.raw`git add -A && git commit -qm change && printf '<promise>COMPLETE</promise>\n'`;
    const run = async (
      phase: "implementer" | "fixer",
      command: string,
    ): Promise<string> => {
      const id = `diff-fixture:${phase}:task`;
      const logging = dashboard.createLoggingBridge(id, phase, {
        orchestrationId: "diff-fixture",
        orchestrationName: "Diff fixture",
        phase,
        taskKey: "task",
      });
      await sandbox.run({
        agent: agent(`set -e\n${command}\n${commit}`),
        prompt: "Write the fixture",
        logging,
      });
      const entry = dashboard.runs.get(id);
      assert(entry);
      entry.status = "completed";
      entry.finishedAt = new Date();
      dashboard.publish({
        type: "run_completed",
        runId: id,
        timestamp: entry.finishedAt,
      });
      return id;
    };
    try {
      const implementer = await run(
        "implementer",
        String.raw`printf 'first\n' > implementation.txt`,
      );
      const fixer = await run(
        "fixer",
        String.raw`printf 'fix\n' > correction.txt`,
      );
      const fixDiff = await recorded(dashboard.url, fixer);
      expect(fixDiff).toMatchObject({
        patch: patchContaining("+fix"),
      });
      expect(patchOf(fixDiff)).not.toContain("implementation.txt");

      await run("fixer", String.raw`printf 'retry\n' > retry.txt`);
      const retryDiff = await recorded(dashboard.url, fixer);
      expect(retryDiff).toMatchObject({
        patch: patchContaining("+retry"),
      });
      expect(patchOf(retryDiff)).not.toContain("correction.txt");

      await run(
        "fixer",
        `node -e "require('node:fs').writeFileSync('large.txt', 'line\\\\n'.repeat(220000))"`,
      );
      const tooLarge = await recorded(dashboard.url, fixer);
      expect(tooLarge).toMatchObject({ status: "too-large" });
      expect(tooLarge).not.toHaveProperty("patch");
      await expect(recorded(dashboard.url, implementer)).resolves.toMatchObject(
        {
          patch: patchContaining("+first"),
        },
      );
    } finally {
      try {
        await sandbox.close();
      } finally {
        await dashboard.close();
      }
    }
  },
  20_000,
);
