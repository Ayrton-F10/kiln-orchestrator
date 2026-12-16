import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { IncomingMessage, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { startDashboard } from "@f10-io/kiln-orchestrator";
import type { SandcastleDashboard } from "@f10-io/kiln-orchestrator";

const dashboards: SandcastleDashboard[] = [];
const dirs: string[] = [];

afterEach(async () => {
  await Promise.allSettled(
    dashboards.splice(0).map(async (dashboard) => dashboard.close()),
  );
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const gitRepo = (base: string, name: string): string => {
  const dir = join(base, name);
  mkdirSync(join(dir, ".sandcastle"), { recursive: true });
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

const world = () => {
  const base = mkdtempSync(join(tmpdir(), "kiln-workspace-removal-"));
  dirs.push(base);
  vi.stubEnv("XDG_DATA_HOME", join(base, "data"));
  return {
    root: gitRepo(base, "root"),
    target: gitRepo(base, "target"),
  };
};

const start = async (cwd: string): Promise<SandcastleDashboard> => {
  const dashboard = await startDashboard({ cwd, vcs: "git" });
  dashboards.push(dashboard);
  return dashboard;
};

const workspaceUrl = (dashboard: SandcastleDashboard, cwd?: string): URL => {
  const url = new URL("/api/workspaces", dashboard.url);
  if (cwd !== undefined) {
    url.searchParams.set("cwd", cwd);
  }
  return url;
};

const openEvents = async (url: URL): Promise<IncomingMessage> => {
  const outgoing = request(url);
  outgoing.end();
  const emitted: unknown = await once(outgoing, "response");
  if (!Array.isArray(emitted)) {
    throw new TypeError("HTTP response missing");
  }
  const incoming: unknown = emitted[0];
  if (!(incoming instanceof IncomingMessage)) {
    throw new TypeError("HTTP response missing");
  }
  return incoming;
};

test("refuses to remove a workspace while its orchestration runs", async () => {
  const input = world();
  const owner = await start(input.target);
  owner.publish({
    type: "orchestration_started",
    runId: "running-orchestration",
    timestamp: new Date(),
  });
  const dashboard = await start(input.root);
  await dashboard.addWorkspace(input.target);

  const response = await fetch(workspaceUrl(dashboard, input.target), {
    method: "DELETE",
  });
  expect(response.status).toBe(409);
  await expect(response.json()).resolves.toStrictEqual({
    error:
      "An orchestration is running in this workspace. Abort it before removing the workspace.",
  });
  await expect(dashboard.removeWorkspace(input.target)).resolves.toBe(false);

  const list = await fetch(workspaceUrl(dashboard));
  await expect(list.json()).resolves.toStrictEqual(
    expect.arrayContaining([expect.objectContaining({ cwd: input.target })]),
  );
});

test("removes a workspace and closes its registry", async () => {
  const input = world();
  const dashboard = await start(input.root);
  await dashboard.addWorkspace(input.target);
  const eventsUrl = new URL("/api/events", dashboard.url);
  eventsUrl.searchParams.set("cwd", input.target);
  const events = await openEvents(eventsUrl);

  const response = await fetch(workspaceUrl(dashboard, input.target), {
    method: "DELETE",
  });
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toStrictEqual({ ok: true });
  await expect.poll(() => events.complete).toBe(true);

  const list = await fetch(workspaceUrl(dashboard));
  const workspaces: unknown = await list.json();
  expect(workspaces).not.toStrictEqual(
    expect.arrayContaining([expect.objectContaining({ cwd: input.target })]),
  );
  await expect(dashboard.removeWorkspace(input.target)).resolves.toBe(false);
});

test("reports invalid workspace removal requests", async () => {
  const input = world();
  const dashboard = await start(input.root);

  const missing = await fetch(workspaceUrl(dashboard, input.target), {
    method: "DELETE",
  });
  expect(missing.status).toBe(404);
  await expect(missing.json()).resolves.toStrictEqual({
    error: "Workspace not found",
  });

  const omitted = await fetch(workspaceUrl(dashboard), { method: "DELETE" });
  expect(omitted.status).toBe(400);
  await expect(omitted.json()).resolves.toStrictEqual({
    error: "Cannot remove default workspace",
  });

  const defaultWorkspace = await fetch(workspaceUrl(dashboard, input.root), {
    method: "DELETE",
  });
  expect(defaultWorkspace.status).toBe(400);
  await expect(defaultWorkspace.json()).resolves.toStrictEqual({
    error: "Cannot remove default workspace",
  });
});
