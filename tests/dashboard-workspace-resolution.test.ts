import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDashboard } from "@f10-io/kiln-orchestrator";
import type { SandcastleDashboard } from "@f10-io/kiln-orchestrator";

const gitRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "dashboard-workspace-resolution-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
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
  return dir;
};

const unknownCwd = "/tmp/kiln-workspace-that-does-not-exist";

const withCwd = (dashboard: SandcastleDashboard, path: string, cwd: string) => {
  const url = new URL(path, dashboard.url);
  url.searchParams.set("cwd", cwd);
  return url;
};

interface RouteCase {
  readonly name: string;
  readonly method: string;
  readonly path: string;
  readonly body?: unknown;
}

const fetchOptions = (method: string, body: unknown): RequestInit => ({
  method,
  ...(body === undefined
    ? {}
    : {
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
});

const unknownWorkspaceCases: readonly RouteCase[] = [
  { name: "state", method: "GET", path: "/api/state" },
  { name: "events", method: "GET", path: "/api/events" },
  { name: "issues", method: "GET", path: "/api/issues" },
  { name: "config", method: "GET", path: "/api/config" },
  { name: "review agent", method: "GET", path: "/api/review-agent" },
  { name: "rerun", method: "POST", path: "/api/runs/run-one/rerun" },
  { name: "abort", method: "POST", path: "/api/runs/run-one/abort" },
  { name: "changes diff", method: "GET", path: "/api/jj/diff" },
  { name: "run diff", method: "GET", path: "/api/runs/run-one/diff" },
  {
    name: "recorded run diff",
    method: "GET",
    path: "/api/runs/run-one/diff?scope=run",
  },
  { name: "report", method: "GET", path: "/api/runs/run-one/report" },
  { name: "work graph read", method: "GET", path: "/api/work-graph" },
  {
    name: "work graph replace",
    method: "PUT",
    path: "/api/work-graph",
    body: { expectedRevision: 0, nodes: [] },
  },
  {
    name: "work graph publish",
    method: "POST",
    path: "/api/work-graph/publish",
    body: { rootId: "root", expectedRevision: 0 },
  },
  {
    name: "orchestrate",
    method: "POST",
    path: "/api/orchestrate",
    body: { prompt: "Start a fixture orchestration." },
  },
  {
    name: "orchestration history",
    method: "PATCH",
    path: "/api/orchestrations/orch-one/history",
    body: { action: "add-tag", tag: "fixture" },
  },
];

describe("dashboard workspace resolution", () => {
  let root = "";
  let dashboard: SandcastleDashboard;

  beforeAll(async () => {
    root = gitRepo();
    dashboard = await startDashboard({ cwd: root, vcs: "git" });
  });

  afterAll(async () => {
    await dashboard?.close();
    if (root !== "") {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each(unknownWorkspaceCases)(
    "returns 404 for an explicit unknown cwd on $name",
    async ({ method, path, body }) => {
      const url = withCwd(dashboard, path, unknownCwd);
      const response = await fetch(url, fetchOptions(method, body));
      expect(response.status).toBe(404);
      await expect(response.json()).resolves.toStrictEqual({
        error: "Workspace not found",
      });
    },
  );

  it("uses the default workspace when cwd is omitted", async () => {
    const omitted = await fetch(new URL("/api/state", dashboard.url));
    expect(omitted.status).toBe(200);

    const explicit = await fetch(withCwd(dashboard, "/api/state", root));
    expect(explicit.status).toBe(200);

    await expect(omitted.json()).resolves.toStrictEqual(await explicit.json());
  });

  it("accepts the default workspace as an explicit cwd", async () => {
    const response = await fetch(withCwd(dashboard, "/api/state", root));
    expect(response.status).toBe(200);
  });
});
