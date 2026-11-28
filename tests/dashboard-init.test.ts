import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import type { IncomingMessage } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { prAgentDoctor, startDashboard } from "@ai-hero/sandcastle";

const gitRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "dashboard-init-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "--allow-empty", "-m", "init"], {
    cwd: dir,
    stdio: "ignore",
  });
  return dir;
};

const orchestrationRepo = (vcs: "git" | "jj"): string => {
  const root = gitRepo();
  if (vcs === "jj") {
    execFileSync("jj", ["git", "init", "--colocate"], { cwd: root });
  }
  return root;
};

const readResponse = async (
  outgoing: ReturnType<typeof request>,
): Promise<IncomingMessage> => {
  const emitted: unknown = await once(outgoing, "response");
  if (!Array.isArray(emitted)) {
    throw new TypeError("HTTP response missing");
  }
  const incoming: unknown = emitted[0];
  if (!(incoming instanceof Object)) {
    throw new TypeError("HTTP response missing");
  }
  return incoming as IncomingMessage;
};

const postJson = async (
  url: URL,
  body: unknown,
): Promise<{ status: number | undefined; body: string }> => {
  const payload = JSON.stringify(body);
  const outgoing = request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  outgoing.end(payload);
  const incoming = await readResponse(outgoing);
  let text = "";
  for await (const chunk of incoming) {
    text += String(chunk);
  }
  return { status: incoming.statusCode, body: text };
};

describe("dashboard workspace initialization", () => {
  let dirs: string[] = [];

  beforeEach(() => {
    dirs = [];
  });

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")(
    "uses the gateway credential and keeps raw provider diagnostics private",
    async () => {
      const root = gitRepo();
      dirs.push(root);
      mkdirSync(join(root, ".sandcastle"));
      writeFileSync(
        join(root, ".sandcastle", ".env"),
        [
          "OPENAI_API_KEY=fixture-gateway-key",
          "OPENCODE_API_KEY=fixture-opencode-key",
          "OPENAI__API_BASE=https://gateway.example.invalid/v1",
        ].join("\n"),
      );
      const bin = join(root, "pr-agent-fixture");
      writeFileSync(
        bin,
        `#!/usr/bin/env node
if (process.env.OPENAI__KEY !== "fixture-gateway-key") process.exit(2);
console.error("AuthenticationError: No valid API key found. Authorization: Bearer fixture-gateway-key");
process.exit(1);
`,
        { mode: 0o700 },
      );

      const result = await prAgentDoctor({ cwd: root, bin });
      expect(result.available).toBe(false);
      expect(result.output).toMatch(/provider rejected/i);
      expect(result.output).not.toContain("fixture-gateway-key");
      expect(result.output).not.toContain("Authorization");
    },
  );

  it("keeps workspace display IDs stable across restarts and project code changes", async () => {
    const root = gitRepo();
    dirs.push(root);
    const directory = join(root, ".sandcastle");
    mkdirSync(directory);
    const config = join(directory, "config.json");
    writeFileSync(config, JSON.stringify({ projectCode: " ar " }));
    writeFileSync(
      join(directory, "dashboard-state.json"),
      JSON.stringify({
        runs: [
          {
            runId: "legacy",
            label: "Earlier run",
            startedAt: "2026-11-01T00:00:00Z",
          },
        ],
      }),
    );
    const getState = async (url: string): Promise<unknown> =>
      (await fetch(new URL("/api/state", url))).json();

    let dashboard = await startDashboard({ cwd: root });
    try {
      dashboard.createLoggingBridge("planner", "Planner", {
        orchestrationId: "orchestration",
        orchestrationName: "Example",
        phase: "planner",
      });
      dashboard.declarePlan({
        orchestrationId: "orchestration",
        name: "Example",
        createdAt: new Date().toISOString(),
        globalPhases: ["planner"],
        taskPhases: [],
        tasks: [],
      });
      dashboard.createStandaloneBridge("standalone", "Standalone");
      expect(await getState(dashboard.url)).toMatchObject({
        runs: [
          { runId: "legacy", displayId: "AR-1" },
          { runId: "planner", orchestrationDisplayId: "AR-2" },
          { runId: "standalone", displayId: "AR-3" },
        ],
        plans: [{ orchestrationId: "orchestration", displayId: "AR-2" }],
      });
      await dashboard.close();
      writeFileSync(config, JSON.stringify({ projectCode: "NEXT" }));
      dashboard = await startDashboard({ cwd: root });
      dashboard.createStandaloneBridge("new", "New run");
      expect(await getState(dashboard.url)).toMatchObject({
        runs: [
          { runId: "legacy", displayId: "AR-1" },
          { runId: "planner", orchestrationDisplayId: "AR-2" },
          { runId: "standalone", displayId: "AR-3" },
          { runId: "new", displayId: "NEXT-4" },
        ],
      });
      writeFileSync(config, "{}");
      dashboard.createStandaloneBridge("default", "No project code");
      expect(await getState(dashboard.url)).toMatchObject({
        runs: expect.arrayContaining([
          expect.objectContaining({ runId: "default", displayId: "RUN-5" }),
        ]),
      });
    } finally {
      await dashboard.close();
    }
  });

  it("shares the display ID sequence between dashboards for the same workspace", async () => {
    const root = gitRepo();
    dirs.push(root);
    const first = await startDashboard({ cwd: root });
    const second = await startDashboard({ cwd: root });
    const schema = z.object({
      runs: z.array(z.object({ runId: z.string(), displayId: z.string() })),
    });
    const getRuns = async (url: string): Promise<z.infer<typeof schema>> =>
      schema.parse(await (await fetch(new URL("/api/state", url))).json());
    try {
      first.createStandaloneBridge("first", "First");
      second.createStandaloneBridge("second", "Second");
      first.createStandaloneBridge("shared", "Shared");
      second.createStandaloneBridge("shared", "Shared");
      const [a, b] = await Promise.all([
        getRuns(first.url),
        getRuns(second.url),
      ]);
      expect(a.runs.find((entry) => entry.runId === "shared")?.displayId).toBe(
        b.runs.find((entry) => entry.runId === "shared")?.displayId,
      );
      expect(
        new Set([...a.runs, ...b.runs].map((entry) => entry.displayId)),
      ).toEqual(new Set(["RUN-1", "RUN-2", "RUN-3"]));
    } finally {
      await first.close();
      await second.close();
    }
  });

  it("recovers a legacy orchestration interrupted during its second deliverable", async () => {
    const root = gitRepo();
    dirs.push(root);
    const directory = join(root, ".sandcastle");
    mkdirSync(directory);
    const startedAt = "2026-11-26T06:18:11.986Z";
    const lastActivity = "2026-11-26T06:18:53.855Z";
    const meta = {
      orchestrationId: "klingon",
      orchestrationName: "Hello-klingon",
    };
    const completed = { status: "completed", review: "approved" };
    writeFileSync(
      join(directory, "dashboard-state.json"),
      JSON.stringify({
        runs: [
          {
            runId: "klingon:planner",
            label: "Planner",
            meta: { ...meta, phase: "planner" },
            status: "completed",
            startedAt,
          },
          {
            runId: "klingon:implementer:test",
            label: "Implementer",
            meta: { ...meta, phase: "implementer", taskKey: "test" },
            status: "running",
            startedAt,
            checkpoint: { baseRef: "base" },
            events: [
              {
                type: "raw",
                line: "tool output",
                timestamp: lastActivity,
                iteration: 1,
              },
            ],
          },
        ],
        plans: [
          {
            ...meta,
            name: "Hello-klingon",
            createdAt: startedAt,
            globalPhases: ["planner", "merger"],
            taskPhases: ["implementer"],
            tasks: [{ key: "script", outcome: completed }, { key: "test" }],
          },
        ],
      }),
    );

    for (const _ of [1, 2]) {
      const dashboard = await startDashboard({ cwd: root, vcs: "git" });
      try {
        const response = await fetch(new URL("/api/state", dashboard.url));
        expect(await response.json()).toMatchObject({
          runs: [
            { runId: "klingon:planner", status: "completed" },
            {
              runId: "klingon:implementer:test",
              status: "aborted",
              finishedAt: lastActivity,
              canRerun: false,
              events: [{ line: "tool output" }],
              error: "Kiln stopped before recording a final result.",
            },
          ],
          plans: [
            {
              outcome: {
                status: "aborted",
                detail: "Kiln stopped before recording a final result.",
                finishedAt: lastActivity,
              },
              tasks: [{ key: "script", outcome: completed }, { key: "test" }],
            },
          ],
        });
        expect(
          dashboard.runs.get("klingon:implementer:test")?.checkpoint,
        ).toEqual({ baseRef: "base" });
      } finally {
        await dashboard.close();
      }
    }
  });

  it("keeps a quiet planner running in a second dashboard and records graceful shutdown", async () => {
    const root = gitRepo();
    dirs.push(root);
    const owner = await startDashboard({ cwd: root, vcs: "git" });
    try {
      owner.createLoggingBridge("quiet:planner", "Planner", {
        orchestrationId: "quiet",
        orchestrationName: "Quiet orchestration",
        phase: "planner",
      });
      const reader = await startDashboard({ cwd: root, vcs: "git" });
      try {
        expect(reader.runs.get("quiet:planner")?.status).toBe("running");
        await owner.close();
      } finally {
        await reader.close();
      }

      const restarted = await startDashboard({ cwd: root, vcs: "git" });
      try {
        expect(restarted.runs.get("quiet:planner")).toMatchObject({
          status: "aborted",
          error: "Kiln stopped before recording a final result.",
          finishedAt: expect.any(Date),
        });
        expect(restarted.plans.has("quiet")).toBe(false);
      } finally {
        await restarted.close();
      }
    } finally {
      await owner.close();
    }
  });

  it("recovers a stopped owner between phases and preserves terminal orchestrations", async () => {
    const root = gitRepo();
    dirs.push(root);
    const directory = join(root, ".sandcastle");
    mkdirSync(directory);
    const startedAt = "2026-11-26T06:17:00.000Z";
    const lastActivity = "2026-11-26T06:18:00.000Z";
    const other = await startDashboard({ cwd: root, vcs: "git" });
    try {
      const plan = {
        createdAt: startedAt,
        globalPhases: ["planner", "merger"],
        taskPhases: ["implementer"],
        tasks: [],
      };
      writeFileSync(
        join(directory, "dashboard-state.json"),
        JSON.stringify({
          runs: [
            {
              runId: "between:planner",
              label: "Planner",
              meta: {
                orchestrationId: "between",
                orchestrationName: "Between phases",
                phase: "planner",
              },
              status: "completed",
              startedAt,
              finishedAt: lastActivity,
            },
          ],
          plans: [
            { ...plan, orchestrationId: "between", name: "Between phases" },
            {
              ...plan,
              orchestrationId: "complete",
              name: "Complete",
              outcome: { status: "completed", finishedAt: lastActivity },
            },
            {
              ...plan,
              orchestrationId: "failed",
              name: "Failed",
              outcome: {
                status: "failed",
                finishedAt: lastActivity,
                detail: "Planner error",
              },
            },
          ],
          activeOrchestrations: [
            [
              "between",
              {
                pid: process.pid,
                port: Number(new URL(other.url).port),
                sessionId: "6a6b9920-75fb-4ebd-bb68-c1bbde22af02",
              },
            ],
          ],
        }),
      );
      const recovered = await startDashboard({ cwd: root, vcs: "git" });
      try {
        expect(recovered.runs.get("between:planner")?.status).toBe("completed");
        expect(recovered.plans.get("between")?.outcome).toEqual({
          status: "aborted",
          finishedAt: lastActivity,
          detail: "Kiln stopped before recording a final result.",
        });
        expect(recovered.plans.get("complete")?.outcome).toEqual({
          status: "completed",
          finishedAt: lastActivity,
        });
        expect(recovered.plans.get("failed")?.outcome).toEqual({
          status: "failed",
          finishedAt: lastActivity,
          detail: "Planner error",
        });
      } finally {
        await recovered.close();
      }
    } finally {
      await other.close();
    }
  });

  it("initializes a folder when it is added as a workspace", async () => {
    const root = gitRepo();
    const target = gitRepo();
    dirs.push(root, target);
    const dashboard = await startDashboard({ cwd: root });
    try {
      const response = await postJson(
        new URL("/api/workspaces", dashboard.url),
        { cwd: target },
      );

      expect(response.status).toBe(201);
      const configPath = join(target, ".sandcastle", "config.json");
      expect(existsSync(configPath)).toBe(true);
      expect(JSON.parse(readFileSync(configPath, "utf8"))).toMatchObject({
        vcs: "git",
        reviewAgent: "pr-agent",
      });
      expect(existsSync(join(target, ".sandcastle", "main.mts"))).toBe(true);
    } finally {
      await dashboard.close();
    }
  }, 30_000);

  it("serves the saved config for the exact requested workspace", async () => {
    const root = gitRepo();
    const target = gitRepo();
    dirs.push(root, target);
    const rootConfig = { agent: "claude-code", model: "root-model" };
    const targetConfig = {
      agent: "opencode",
      model: "target-model",
      sandboxProvider: "docker",
      reviewAgent: "builtin",
    };
    for (const [cwd, config] of [
      [root, rootConfig],
      [target, targetConfig],
    ] as const) {
      mkdirSync(join(cwd, ".sandcastle"));
      writeFileSync(
        join(cwd, ".sandcastle", "config.json"),
        JSON.stringify(config),
      );
    }
    const dashboard = await startDashboard({ cwd: root });
    const getConfig = (cwd?: string): Promise<Response> => {
      const url = new URL("/api/config", dashboard.url);
      if (cwd !== undefined) url.searchParams.set("cwd", cwd);
      return fetch(url);
    };
    try {
      await dashboard.addWorkspace(target);
      expect(await (await getConfig()).json()).toEqual(rootConfig);
      expect(await (await getConfig(target)).json()).toEqual(targetConfig);
      expect((await getConfig(join(target, "unknown"))).status).toBe(404);

      const path = join(target, ".sandcastle", "config.json");
      writeFileSync(path, "{");
      expect((await getConfig(target)).status).toBe(500);
      writeFileSync(path, "null");
      expect((await getConfig(target)).status).toBe(500);
      rmSync(path);
      expect(await (await getConfig(target)).json()).toEqual({});
      mkdirSync(path);
      expect((await getConfig(target)).status).toBe(500);
    } finally {
      await dashboard.close();
    }
  });

  it("persists tags and archive metadata independently for a legacy orchestration", async () => {
    const root = gitRepo();
    dirs.push(root);
    const id = "legacy-orchestration";
    const dashboard = await startDashboard({ cwd: root });
    const update = (edit: unknown): Promise<Response> =>
      fetch(new URL(`/api/orchestrations/${id}/history`, dashboard.url), {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(edit),
      });
    try {
      dashboard.createLoggingBridge("legacy-planner", "Planner", {
        orchestrationId: id,
        orchestrationName: "Legacy orchestration",
        phase: "planner",
      });
      const updates = await Promise.all([
        update({ action: "add-tag", tag: " Epic A " }),
        update({ action: "add-tag", tag: "Failed" }),
        update({ action: "set-archived", archived: true }),
      ]);
      expect(updates.map((response) => response.status)).toEqual([
        200, 200, 200,
      ]);
      const duplicate = await update({ action: "add-tag", tag: "EPIC A" });
      const data: unknown = await duplicate.json();
      expect(data).toMatchObject({
        orchestrationId: id,
        tags: expect.arrayContaining(["Epic A", "Failed"]),
        archived: true,
      });
      const removal = await update({ action: "remove-tag", tag: "FAILED" });
      expect(await removal.json()).toEqual({
        orchestrationId: id,
        tags: ["Epic A"],
        archived: true,
      });
      expect((await update({ action: "add-tag", tag: " " })).status).toBe(400);
      expect(
        (
          await fetch(
            new URL("/api/orchestrations/missing/history", dashboard.url),
            {
              method: "PATCH",
              body: JSON.stringify({ action: "set-archived", archived: true }),
            },
          )
        ).status,
      ).toBe(404);
    } finally {
      await dashboard.close();
    }

    const restarted = await startDashboard({ cwd: root });
    try {
      const state = await fetch(new URL("/api/state", restarted.url));
      expect(await state.json()).toMatchObject({
        orchestrationHistory: [
          { orchestrationId: id, tags: ["Epic A"], archived: true },
        ],
        runs: [{ runId: "legacy-planner", status: "aborted" }],
      });
      const restore = await fetch(
        new URL(`/api/orchestrations/${id}/history`, restarted.url),
        {
          method: "PATCH",
          body: JSON.stringify({ action: "set-archived", archived: false }),
        },
      );
      expect(await restore.json()).toEqual({
        orchestrationId: id,
        tags: ["Epic A"],
        archived: false,
      });
    } finally {
      await restarted.close();
    }
  });

  it.skipIf(process.platform === "win32")(
    "cancels the orchestration process when the dashboard aborts its active phase",
    async () => {
      const root = gitRepo();
      const bin = mkdtempSync(join(tmpdir(), "dashboard-abort-bin-"));
      dirs.push(root, bin);
      mkdirSync(join(root, ".sandcastle"));
      writeFileSync(
        join(root, ".sandcastle", "config.json"),
        JSON.stringify({
          agent: "opencode",
          sandboxProvider: "no-sandbox",
          reviewAgent: "builtin",
        }),
      );
      const pidFile = join(bin, "planner-pid");
      writeFileSync(
        join(bin, "opencode"),
        `#!/bin/sh\nprintf '%s\\n' "$$" > '${pidFile}'\nexec sleep 45\n`,
        { mode: 0o755 },
      );
      vi.stubEnv("PATH", [bin, process.env.PATH].join(delimiter));
      const dashboard = await startDashboard({ cwd: root, vcs: "git" });
      try {
        const launch = await postJson(
          new URL("/api/orchestrate", dashboard.url),
          {
            prompt: "Pause the fixture planner.",
          },
        );
        expect(launch.status).toBe(202);
        await expect
          .poll(() => existsSync(pidFile), { timeout: 5000 })
          .toBe(true);
        const planner = [...dashboard.runs.values()].find(
          (run) => run.meta?.phase === "planner",
        );
        expect(planner?.status).toBe("running");
        const url = new URL(
          `/api/runs/${encodeURIComponent(planner!.runId)}/abort`,
          dashboard.url,
        );
        expect((await postJson(url, {})).status).toBe(200);
        expect(planner?.status).toBe("aborted");
        expect(planner?.error).toBe("Aborted from dashboard");
        const pid = Number(readFileSync(pidFile, "utf8"));
        await expect
          .poll(
            () => {
              try {
                const status = execFileSync(
                  "ps",
                  ["-p", String(pid), "-o", "stat="],
                  {
                    encoding: "utf8",
                    stdio: ["ignore", "pipe", "ignore"],
                  },
                ).trim();
                return status !== "" && !status.startsWith("Z");
              } catch {
                return false;
              }
            },
            { timeout: 5000 },
          )
          .toBe(false);
      } finally {
        await dashboard.close();
      }
    },
    15_000,
  );

  const hasJj = (process.env.PATH ?? "")
    .split(delimiter)
    .some((dir) => existsSync(join(dir, "jj")));
  const retryVcs = hasJj ? (["git", "jj"] as const) : (["git"] as const);

  const skipDirectJj = process.platform === "win32" || !hasJj;

  it.skipIf(skipDirectJj)(
    "executes one declared Jujutsu deliverable, reviews its exact patch and retains it by bookmark",
    async () => {
      const root = gitRepo();
      const bin = mkdtempSync(join(tmpdir(), "dashboard-direct-bin-"));
      dirs.push(root, bin);
      const jj = (...args: string[]) =>
        execFileSync("jj", args, { cwd: root, encoding: "utf8" }).trim();
      jj("git", "init", "--colocate");
      mkdirSync(join(root, ".sandcastle"));
      writeFileSync(join(root, ".git", "info", "exclude"), "/.sandcastle/\n");
      writeFileSync(
        join(root, ".sandcastle", "config.json"),
        JSON.stringify({
          agent: "opencode",
          sandboxProvider: "no-sandbox",
          reviewAgent: "pr-agent",
        }),
      );
      writeFileSync(
        join(bin, "opencode"),
        `#!/bin/sh
for arg do prompt="$arg"; done
case "$prompt" in *'Key: direct-fixture'*) ;; *) exit 21 ;; esac
printf 'reviewed content\n' > result.txt
printf '%s\n' '{"type":"text","part":{"type":"text","text":"<promise>COMPLETE</promise>"}}'
`,
        { mode: 0o755 },
      );
      const reviewer = join(bin, "pr-agent");
      writeFileSync(
        reviewer,
        `#!/bin/sh
[ "$1" != doctor ] || exit 0
[ "$1" = --diff-file ] || exit 22
grep -q '^diff --git a/result.txt b/result.txt$' "$2" || exit 23
[ "$5" = --json-output ] || exit 24
printf '%s\n' '{"review":{"key_issues_to_review":[],"security_concerns":"No"}}' > "$6"
`,
        { mode: 0o755 },
      );
      vi.stubEnv("PATH", [bin, process.env.PATH].join(delimiter));
      vi.stubEnv("PR_AGENT_BIN", reviewer);
      const dashboard = await startDashboard({ cwd: root, vcs: "jj" });
      try {
        const endpoint = new URL("/api/orchestrate", dashboard.url);
        const task = {
          key: "direct-fixture",
          title: "Direct fixture",
          body: "Create result.txt with one line.",
          acceptance: ["result.txt contains reviewed content"],
        };
        await expect(
          postJson(endpoint, { task, prompt: "ambiguous" }),
        ).resolves.toMatchObject({ status: 400 });
        await expect(
          postJson(endpoint, { task: { ...task, acceptance: [] } }),
        ).resolves.toMatchObject({ status: 400 });
        await expect(
          postJson(endpoint, {
            task,
            bookmark: "work/direct-fixture",
            maxIterations: 1,
          }),
        ).resolves.toMatchObject({ status: 202 });
        await expect
          .poll(() => [...dashboard.plans.values()][0]?.outcome?.status, {
            timeout: 10_000,
          })
          .toBe("completed");
        const [plan] = dashboard.plans.values();
        expect(plan?.globalPhases).toStrictEqual(["merger"]);
        expect(plan?.tasks[0]?.outcome?.review).toBe("approved");
        expect(
          [...dashboard.runs.values()].map((run) => run.meta?.phase),
        ).toStrictEqual(["implementer", "reviewer", "merger"]);
        expect(readFileSync(join(root, "result.txt"), "utf8")).toBe(
          "reviewed content\n",
        );
        expect(
          jj(
            "diff",
            "--name-only",
            "--from",
            "work/direct-fixture",
            "--to",
            "@",
          ),
        ).toBe("");
        expect(
          jj(
            "log",
            "-r",
            "work/direct-fixture",
            "--no-graph",
            "-T",
            "commit_id",
          ),
        ).toBe(plan?.tasks[0]?.outcome?.reviewedRevision);
      } finally {
        await dashboard.close();
        vi.unstubAllEnvs();
      }
    },
    15_000,
  );

  it.each(retryVcs)(
    "rejects source changes at dashboard launch with %s",
    async (vcs) => {
      const root = orchestrationRepo(vcs);
      dirs.push(root);
      mkdirSync(join(root, ".sandcastle"));
      writeFileSync(
        join(root, ".sandcastle", "config.json"),
        JSON.stringify({ reviewAgent: "builtin" }),
      );
      writeFileSync(join(root, "dirty.txt"), "uncommitted source");
      const dashboard = await startDashboard({ cwd: root, vcs });
      try {
        await expect(
          postJson(new URL("/api/orchestrate", dashboard.url), {
            prompt: "Leave the source change alone.",
            vcs,
          }),
        ).resolves.toMatchObject({ status: 202 });
        await expect
          .poll(() => [...dashboard.runs.values()][0]?.error)
          .toMatch(/uncommitted changes/u);
        expect(dashboard.plans.size).toBe(0);
        expect(readFileSync(join(root, "dirty.txt"), "utf8")).toBe(
          "uncommitted source",
        );
      } finally {
        await dashboard.close();
      }
    },
  );

  it.skipIf(process.platform === "win32").each(retryVcs)(
    "resumes a persisted planner failure and then reruns only the failed reviewer with %s",
    async (vcs) => {
      const root = gitRepo();
      if (vcs === "jj") {
        execFileSync("jj", ["git", "init", "--colocate"], {
          cwd: root,
          stdio: "ignore",
        });
      }
      const bin = mkdtempSync(join(tmpdir(), "dashboard-rerun-bin-"));
      dirs.push(root, bin);
      const plan = {
        tasks: [
          {
            key: "first",
            title: "First deliverable",
            body: "Produce the first fixture.",
            dependsOn: [],
            branch: "sandcastle/first",
          },
          {
            key: "second",
            title: "Second deliverable",
            body: "Produce the dependent fixture.",
            dependsOn: ["first"],
            branch: "sandcastle/second",
          },
        ],
      };
      const event = (text: string): string =>
        JSON.stringify({ type: "text", part: { type: "text", text } });
      writeFileSync(
        join(bin, "opencode"),
        `#!/bin/sh
for arg do prompt="$arg"; done
case "$prompt" in
  *'# TASK DOCUMENT'*)
    [ -f '${join(bin, "planner-ready")}' ] || exit 1
    printf '%s\\n' '${event(`<plan>${JSON.stringify(plan)}</plan>`)}' ;;
  *'Review deliverable first:'*)
    [ -f '${join(bin, "reviewer-ready")}' ] || exit 1
    printf '%s\\n' '${event('<review>{"approved":true,"comments":""}</review>')}' ;;
  *'# REVIEW'*)
    printf '%s\\n' '${event('<review>{"approved":true,"comments":""}</review>')}' ;;
  *) printf '%s\\n' '${event("<promise>COMPLETE</promise>")}' ;;
esac
`,
        { mode: 0o755 },
      );
      vi.stubEnv("PATH", [bin, process.env.PATH].join(delimiter));
      mkdirSync(join(root, ".sandcastle"), { recursive: true });
      writeFileSync(
        join(root, ".sandcastle", "config.json"),
        JSON.stringify({ reviewAgent: "builtin" }),
      );
      const options = { cwd: root, vcs };
      let dashboard = await startDashboard(options);
      try {
        const launch = await postJson(
          new URL("/api/orchestrate", dashboard.url),
          {
            cwd: root,
            prompt: "Complete the two fixtures.",
            issue: "o/r#1",
            agent: "opencode",
            model: "opencode/big-pickle",
            sandbox: "no-sandbox",
            maxIterations: 1,
          },
        );
        expect(launch.status).toBe(202);
        const runs = () => [...dashboard.runs.values()];
        const getRun = (phase: string, taskKey?: string) =>
          runs().find(
            (run) => run.meta?.phase === phase && run.meta.taskKey === taskKey,
          );
        await expect
          .poll(() => getRun("planner")?.status, { timeout: 10_000 })
          .toBe("failed");
        await dashboard.close();
        dashboard = await startDashboard(options);
        const retry = (runId: string) =>
          postJson(
            new URL(
              `/api/runs/${encodeURIComponent(runId)}/rerun`,
              dashboard.url,
            ),
            {},
          );
        const plannerId = getRun("planner")!.runId;
        const state = await fetch(new URL("/api/state", dashboard.url));
        expect(await state.json()).toMatchObject({
          runs: [{ runId: plannerId, status: "failed", canRerun: true }],
        });
        writeFileSync(join(bin, "planner-ready"), "");
        expect((await retry(plannerId)).status).toBe(202);
        await expect
          .poll(() => [...dashboard.plans.values()][0]?.outcome?.status, {
            timeout: 10_000,
          })
          .toBe("failed");
        expect([...dashboard.plans.values()][0]?.issueRef).toBe("o/r#1");
        expect(getRun("planner")?.status).toBe("completed");
        expect(getRun("reviewer", "first")?.status).toBe("failed");
        expect(getRun("implementer", "second")).toBeUndefined();
        const planner = getRun("planner");
        const implemented = getRun("implementer", "first");
        expect((await retry(plannerId)).status).toBe(409);
        writeFileSync(join(bin, "reviewer-ready"), "");
        const failedReviewer = getRun("reviewer", "first")!;
        const reviewerId = failedReviewer.runId;
        if (vcs === "jj")
          expect(failedReviewer.checkpoint?.workspace).toBeDefined();
        const offOrigin = await fetch(
          new URL(
            `/api/runs/${encodeURIComponent(reviewerId)}/rerun`,
            dashboard.url,
          ),
          { method: "POST", headers: { origin: "https://example.test" } },
        );
        expect(offOrigin.status).toBe(403);
        const retries = await Promise.all([
          retry(reviewerId),
          retry(reviewerId),
        ]);
        expect(retries.map((response) => response.status).sort()).toEqual([
          202, 409,
        ]);
        await expect
          .poll(() => [...dashboard.plans.values()][0]?.outcome?.status, {
            timeout: 10_000,
          })
          .toBe("completed");
        expect(getRun("planner")).toBe(planner);
        expect(getRun("implementer", "first")).toBe(implemented);
        expect(getRun("reviewer", "first")?.status).toBe("completed");
        expect(getRun("reviewer", "first")?.checkpoint?.workspace).toEqual(
          failedReviewer.checkpoint?.workspace,
        );
        expect(getRun("implementer", "second")?.status).toBe("completed");
        expect(getRun("merger")?.status).toBe("completed");
      } finally {
        await dashboard.close();
        vi.unstubAllEnvs();
      }
    },
    40_000,
  );

  it.skipIf(process.platform === "win32")(
    "keeps an already integrated deliverable out of PR-Agent",
    async () => {
      const root = gitRepo();
      const bin = mkdtempSync(join(tmpdir(), "dashboard-review-bin-"));
      dirs.push(root, bin);
      const git = (...args: string[]): void => {
        execFileSync("git", args, { cwd: root, stdio: "ignore" });
      };
      git("switch", "-c", "sandcastle/task-existing");
      writeFileSync(join(root, "deliverable.txt"), "Already implemented\n");
      git("add", "deliverable.txt");
      git("commit", "-m", "Implement deliverable");
      git("switch", "main");
      git(
        "merge",
        "--no-ff",
        "sandcastle/task-existing",
        "-m",
        "Integrate deliverable",
      );
      mkdirSync(join(root, ".sandcastle"));
      writeFileSync(
        join(root, ".sandcastle", "config.json"),
        JSON.stringify({
          vcs: "git",
          agent: "opencode",
          reviewAgent: "pr-agent",
          sandboxProvider: "no-sandbox",
        }),
      );
      const plan = JSON.stringify({
        tasks: [
          {
            key: "existing",
            title: "Existing deliverable",
            body: "Keep the implemented file.",
            acceptance: ["deliverable.txt exists"],
            dependsOn: [],
            branch: "sandcastle/task-existing",
          },
        ],
      });
      const event = (text: string): string =>
        JSON.stringify({ type: "text", part: { type: "text", text } });
      writeFileSync(
        join(bin, "opencode"),
        `#!/bin/sh
for arg do prompt="$arg"; done
case "$prompt" in
  *'# TASK DOCUMENT'*) printf '%s\n' '${event(`<plan>${plan}</plan>`)}' ;;
  *) printf '%s\n' '${event("<promise>COMPLETE</promise>")}' ;;
esac
`,
        { mode: 0o755 },
      );
      const prAgent = join(bin, "pr-agent");
      writeFileSync(
        prAgent,
        `#!/bin/sh\nif [ "$1" = doctor ]; then exit 0; fi\necho 'pr-agent: error: No diff content received (empty stdin/file)' >&2\nexit 1\n`,
        { mode: 0o755 },
      );
      vi.stubEnv("PATH", [bin, process.env.PATH].join(delimiter));
      vi.stubEnv("PR_AGENT_BIN", prAgent);
      const dashboard = await startDashboard({ cwd: root, vcs: "git" });
      try {
        const response = await postJson(
          new URL("/api/orchestrate", dashboard.url),
          {
            cwd: root,
            prompt: "Keep the already implemented deliverable.",
            maxIterations: 1,
          },
        );
        expect(response.status).toBe(202);
        await expect
          .poll(
            () =>
              [...dashboard.runs.values()].some(
                ({ meta, status }) =>
                  meta?.phase === "reviewer" && status !== "running",
              ),
            { timeout: 5000 },
          )
          .toBe(true);
        const phases = [...dashboard.runs.values()];
        expect(
          phases.find((run) => run.meta?.phase === "implementer")?.status,
        ).toBe("completed");
        const review = phases.find((run) => run.meta?.phase === "reviewer");
        expect(review?.status, review?.error).toBe("completed");
        const report = await fetch(
          new URL(
            `/api/runs/${encodeURIComponent(review?.runId ?? "")}/report?format=json`,
            dashboard.url,
          ),
        );
        expect(report.status).toBe(200);
        expect(await report.json()).toMatchObject({
          review_skipped: expect.stringContaining("No changes to review"),
        });
        await expect
          .poll(() => [...dashboard.plans.values()][0]?.outcome?.status, {
            timeout: 5000,
          })
          .toBe("completed");
        const plan = [...dashboard.plans.values()][0];
        expect(plan?.tasks[0]?.outcome).toMatchObject({
          status: "completed",
          review: "skipped",
          noChanges: true,
        });
        await expect
          .poll(
            () =>
              [...dashboard.runs.values()].find(
                ({ meta }) => meta?.phase === "merger",
              )?.status,
            { timeout: 5000 },
          )
          .toBe("completed");
      } finally {
        await dashboard.close();
        vi.unstubAllEnvs();
      }
    },
    15_000,
  );
});
