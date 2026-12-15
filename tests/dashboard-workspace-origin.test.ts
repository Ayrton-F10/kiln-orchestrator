import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDashboard } from "@f10-io/kiln-orchestrator";

type Dashboard = Awaited<ReturnType<typeof startDashboard>>;

const gitRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "dashboard-workspace-origin-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync(
    "git",
    [
      "-c",
      "user.name=test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "--allow-empty",
      "-m",
      "init",
    ],
    { cwd: dir, stdio: "ignore" },
  );
  return dir;
};

describe("workspace routes origin guard", () => {
  let root: string;
  let dashboard: Dashboard;

  beforeAll(async () => {
    root = gitRepo();
    dashboard = await startDashboard({ cwd: root });
  });

  afterAll(async () => {
    await dashboard?.close();
    if (root !== undefined) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  const workspaceUrl = (cwd?: string): URL => {
    const url = new URL("/api/workspaces", dashboard.url);
    if (cwd !== undefined) {
      url.searchParams.set("cwd", cwd);
    }
    return url;
  };

  it("rejects adding a workspace from a foreign Origin", async () => {
    const response = await fetch(workspaceUrl(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://evil.example",
      },
      body: JSON.stringify({ cwd: root }),
    });

    expect(response.status).toBe(403);
  });

  it("rejects adding a workspace without an Origin that is marked cross-site", async () => {
    const response = await fetch(workspaceUrl(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "sec-fetch-site": "cross-site",
      },
      body: JSON.stringify({ cwd: root }),
    });

    expect(response.status).toBe(403);
  });

  it("rejects removing a workspace from a foreign Origin", async () => {
    const response = await fetch(workspaceUrl(root), {
      method: "DELETE",
      headers: { origin: "http://evil.example" },
    });

    expect(response.status).toBe(403);
  });

  it("rejects removing a workspace without an Origin that is marked cross-site", async () => {
    const response = await fetch(workspaceUrl(root), {
      method: "DELETE",
      headers: { "sec-fetch-site": "cross-site" },
    });

    expect(response.status).toBe(403);
  });

  it("leaves the read-only workspace listing unguarded", async () => {
    const response = await fetch(workspaceUrl(), {
      headers: { origin: "http://evil.example" },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toStrictEqual(
      expect.arrayContaining([expect.objectContaining({ cwd: root })]),
    );
  });

  it("keeps the existing workspace validation for a same-origin request", async () => {
    const response = await fetch(workspaceUrl(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: new URL(dashboard.url).origin,
      },
      body: JSON.stringify({}),
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toStrictEqual({
      error: "cwd is required",
    });
  });
});
