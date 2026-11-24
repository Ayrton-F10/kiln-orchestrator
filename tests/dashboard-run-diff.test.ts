import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, assert, expect, test } from "vitest";
import { createSandbox, startDashboard } from "@ai-hero/sandcastle";
import type { AgentProvider } from "@ai-hero/sandcastle";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

const hasJj = spawnSync("jj", ["--version"], { stdio: "ignore" }).status === 0;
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

for (const vcs of ["git", "jj"] as const) {
  test.skipIf(process.platform === "win32" || (vcs === "jj" && !hasJj))(
    `updates the combined ${vcs} diff after each iteration and restores it from history`,
    async () => {
      const cwd = await repo(vcs);
      const gateDir = await mkdtemp(join(tmpdir(), "dashboard-diff-gate-"));
      dirs.push(gateDir);
      const gate = join(gateDir, "continue");
      const dashboard = await startDashboard({ cwd, vcs });
      const commit =
        vcs === "git" ? "git add -A && git commit -qm iteration" : ":";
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
        runId = run.runId;
        expect(run.status).toBe("running");
        expect(await recorded(dashboard.url, runId)).toMatchObject({
          status: "ready",
          patch: expect.stringContaining("+temporary"),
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
          patch: expect.stringContaining("+second"),
        });
        assert(typeof diff === "object" && diff !== null && "patch" in diff);
        expect(diff.patch).toContain("-remove me");
        expect(diff.patch).not.toContain("restore.txt");
        expect(diff.patch).not.toContain("+first");
      } finally {
        await restarted.close();
      }
    },
    25_000,
  );
}

test.skipIf(process.platform === "win32")(
  "isolates phase and rerun baselines and caps saved patches",
  async () => {
    const cwd = await repo("git");
    const dashboard = await startDashboard({ cwd, vcs: "git" });
    const sandbox = await createSandbox({
      cwd,
      branch: "diff-fixture",
      sandbox: noSandbox(),
    });
    const commit =
      "git add -A && git commit -qm change && printf '<promise>COMPLETE</promise>\\n'";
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
        "printf 'first\\n' > implementation.txt",
      );
      const fixer = await run("fixer", "printf 'fix\\n' > correction.txt");
      const fixDiff = await recorded(dashboard.url, fixer);
      expect(fixDiff).toMatchObject({ patch: expect.stringContaining("+fix") });
      assert(
        typeof fixDiff === "object" && fixDiff !== null && "patch" in fixDiff,
      );
      expect(fixDiff.patch).not.toContain("implementation.txt");

      await run("fixer", "printf 'retry\\n' > retry.txt");
      const retryDiff = await recorded(dashboard.url, fixer);
      expect(retryDiff).toMatchObject({
        patch: expect.stringContaining("+retry"),
      });
      assert(
        typeof retryDiff === "object" &&
          retryDiff !== null &&
          "patch" in retryDiff,
      );
      expect(retryDiff.patch).not.toContain("correction.txt");

      await run(
        "fixer",
        `node -e "require('node:fs').writeFileSync('large.txt', 'line\\\\n'.repeat(220000))"`,
      );
      const tooLarge = await recorded(dashboard.url, fixer);
      expect(tooLarge).toMatchObject({ status: "too-large" });
      expect(tooLarge).not.toHaveProperty("patch");
      expect(await recorded(dashboard.url, implementer)).toMatchObject({
        patch: expect.stringContaining("+first"),
      });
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
