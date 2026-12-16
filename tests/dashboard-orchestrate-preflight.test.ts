import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startDashboard } from "@f10-io/kiln-orchestrator";
import type { SandcastleDashboard } from "@f10-io/kiln-orchestrator";

const errorOf = (body: unknown): string => {
  if (
    typeof body === "object" &&
    body !== null &&
    "error" in body &&
    typeof body.error === "string"
  ) {
    return body.error;
  }
  throw new TypeError("expected an error body");
};

const gitRepo = (options: { readonly commit: boolean }): string => {
  const dir = mkdtempSync(join(tmpdir(), "dashboard-preflight-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  if (options.commit) {
    execFileSync(
      "git",
      [
        "-c",
        "user.name=test",
        "-c",
        "user.email=test@example.com",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--allow-empty",
        "-m",
        "init",
      ],
      { cwd: dir, stdio: "ignore" },
    );
  }
  return dir;
};

const launch = async (
  dashboard: SandcastleDashboard,
  body: unknown,
): Promise<Response> =>
  fetch(new URL("/api/orchestrate", dashboard.url), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("dashboard orchestrate preflight", () => {
  let dirs: string[] = [];

  beforeEach(() => {
    dirs = [];
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects a Git repository with no commit before initializing it", async () => {
    const root = gitRepo({ commit: false });
    dirs.push(root);
    const dashboard = await startDashboard({ cwd: root, vcs: "git" });
    try {
      const response = await launch(dashboard, { prompt: "Start a fixture." });
      expect(response.status).toBe(400);
      const body: unknown = await response.json();
      expect(errorOf(body)).toContain("no commits yet");
      expect(existsSync(join(root, ".sandcastle", "config.json"))).toBe(false);
      expect(dashboard.runs.size).toBe(0);
      expect(dashboard.plans.size).toBe(0);
    } finally {
      await dashboard.close();
    }
  });

  it.each([
    {
      name: "unknown agent",
      body: { prompt: "Start a fixture.", agent: "ghost" },
      reason: 'Unknown agent "ghost"',
    },
    {
      name: "unknown sandbox provider",
      body: { prompt: "Start a fixture.", sandbox: "ghost" },
      reason: 'Unknown sandbox provider "ghost"',
    },
    {
      name: "invalid model",
      body: { prompt: "Start a fixture.", model: "not-a-model" },
      reason: 'Invalid model "not-a-model"',
    },
    {
      name: "blank model",
      body: { prompt: "Start a fixture.", agent: "claude-code", model: "   " },
      reason: 'No model configured for agent "claude-code"',
    },
  ])(
    "rejects an $name before initializing a fresh workspace",
    async ({ body, reason }) => {
      const root = gitRepo({ commit: true });
      dirs.push(root);
      const dashboard = await startDashboard({ cwd: root, vcs: "git" });
      try {
        const response = await launch(dashboard, body);
        expect(response.status).toBe(400);
        const payload: unknown = await response.json();
        expect(errorOf(payload)).toContain(reason);
        expect(existsSync(join(root, ".sandcastle", "config.json"))).toBe(
          false,
        );
        expect(dashboard.runs.size).toBe(0);
        expect(dashboard.plans.size).toBe(0);
      } finally {
        await dashboard.close();
      }
    },
  );

  it("rejects an unknown choice and bad model in an existing config", async () => {
    const root = gitRepo({ commit: true });
    dirs.push(root);
    const configPath = join(root, ".sandcastle", "config.json");
    mkdirSync(join(root, ".sandcastle"));
    writeFileSync(
      configPath,
      JSON.stringify({
        agent: "opencode",
        model: "not-a-model",
        sandboxProvider: "no-sandbox",
        reviewAgent: "builtin",
      }),
    );
    const dashboard = await startDashboard({ cwd: root, vcs: "git" });
    try {
      const invalidModel = await launch(dashboard, {
        prompt: "Start a fixture.",
      });
      expect(invalidModel.status).toBe(400);
      expect(errorOf(await invalidModel.json())).toContain(
        'Invalid model "not-a-model"',
      );
      writeFileSync(
        configPath,
        JSON.stringify({ agent: "ghost", sandboxProvider: "no-sandbox" }),
      );
      const unknownAgent = await launch(dashboard, {
        prompt: "Start a fixture.",
      });
      expect(unknownAgent.status).toBe(400);
      expect(errorOf(await unknownAgent.json())).toContain(
        'Unknown agent "ghost"',
      );
      expect(dashboard.runs.size).toBe(0);
      expect(dashboard.plans.size).toBe(0);
    } finally {
      await dashboard.close();
    }
  });

  it.skipIf(process.platform === "win32")(
    "keeps a failed launch linked to its issue and persists it as failed",
    async () => {
      const root = gitRepo({ commit: true });
      const bin = mkdtempSync(join(tmpdir(), "dashboard-preflight-bin-"));
      dirs.push(root, bin);
      writeFileSync(join(bin, "opencode"), "#!/bin/sh\nexit 1\n", {
        mode: 0o755,
      });
      vi.stubEnv("PATH", [bin, process.env.PATH].join(delimiter));
      let dashboard = await startDashboard({ cwd: root, vcs: "git" });
      try {
        const response = await launch(dashboard, {
          prompt: "Fail before planning.",
          issue: "owner/repo#7",
          agent: "opencode",
          sandbox: "no-sandbox",
          reviewAgent: "builtin",
          maxIterations: 1,
        });
        expect(response.status).toBe(202);
        const planner = () =>
          [...dashboard.runs.values()].find(
            (run) => run.meta?.phase === "planner",
          );
        await expect
          .poll(() => planner()?.issueRef, { timeout: 15_000 })
          .toBe("owner/repo#7");
        await expect
          .poll(() => planner()?.status, { timeout: 15_000 })
          .toBe("failed");
        const failedRunId = planner()?.runId;
        await dashboard.close();
        dashboard = await startDashboard({ cwd: root, vcs: "git" });
        const state = await fetch(new URL("/api/state", dashboard.url));
        await expect(state.json()).resolves.toMatchObject({
          runs: [
            {
              runId: failedRunId,
              issueRef: "owner/repo#7",
              status: "failed",
            },
          ],
        });
      } finally {
        await dashboard.close();
      }
    },
    30_000,
  );
});
