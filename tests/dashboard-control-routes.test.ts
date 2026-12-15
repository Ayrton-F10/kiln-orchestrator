import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startDashboard } from "@f10-io/kiln-orchestrator";

const foreignOrigin = "https://evil.example";
const crossSite = { "sec-fetch-site": "cross-site" };

const gitRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "dashboard-control-routes-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Sandcastle Test",
      "-c",
      "user.email=sandcastle@example.com",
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

describe("dashboard control route origin guard", () => {
  let dirs: string[] = [];

  beforeEach(() => {
    dirs = [];
  });

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("guards rerun while still allowing non-cross-site callers without an Origin", async () => {
    const root = gitRepo();
    dirs.push(root);
    const dashboard = await startDashboard({ cwd: root });
    try {
      const url = new URL("/api/runs/missing/rerun", dashboard.url);
      const foreign = await fetch(url, {
        method: "POST",
        headers: { origin: foreignOrigin },
      });
      expect(foreign.status).toBe(403);

      const missingOrigin = await fetch(url, {
        method: "POST",
        headers: crossSite,
      });
      expect(missingOrigin.status).toBe(403);

      const sameOrigin = await fetch(url, {
        method: "POST",
        headers: { origin: new URL(dashboard.url).origin },
      });
      expect(sameOrigin.status).not.toBe(403);

      const allowed = await fetch(url, { method: "POST" });
      expect(allowed.status).not.toBe(403);
    } finally {
      await dashboard.close();
    }
  });

  it("guards abort while still allowing non-cross-site callers without an Origin", async () => {
    const root = gitRepo();
    dirs.push(root);
    const dashboard = await startDashboard({ cwd: root });
    try {
      dashboard.createStandaloneBridge("one", "One");
      dashboard.createStandaloneBridge("same-origin", "Same origin");
      const sameOriginUrl = new URL(
        "/api/runs/same-origin/abort",
        dashboard.url,
      );
      const sameOrigin = await fetch(sameOriginUrl, {
        method: "POST",
        headers: { origin: new URL(dashboard.url).origin },
      });
      expect(sameOrigin.status).toBe(200);
      expect(
        dashboard.runs.get("same-origin")?.abortController.signal.aborted,
      ).toBe(true);

      const url = new URL("/api/runs/one/abort", dashboard.url);
      const foreign = await fetch(url, {
        method: "POST",
        headers: { origin: foreignOrigin },
      });
      expect(foreign.status).toBe(403);

      const missingOrigin = await fetch(url, {
        method: "POST",
        headers: crossSite,
      });
      expect(missingOrigin.status).toBe(403);
      expect(dashboard.runs.get("one")?.abortController.signal.aborted).toBe(
        false,
      );

      const allowed = await fetch(url, { method: "POST" });
      expect(allowed.status).toBe(200);
      expect(dashboard.runs.get("one")?.abortController.signal.aborted).toBe(
        true,
      );
    } finally {
      await dashboard.close();
    }
  });

  it("guards history edits while still allowing non-cross-site callers without an Origin", async () => {
    const root = gitRepo();
    dirs.push(root);
    const dashboard = await startDashboard({ cwd: root });
    try {
      const id = "legacy-orchestration";
      dashboard.createLoggingBridge("legacy-planner", "Planner", {
        orchestrationId: id,
        orchestrationName: "Legacy orchestration",
        phase: "planner",
      });
      const url = new URL(`/api/orchestrations/${id}/history`, dashboard.url);
      const edit = { action: "add-tag", tag: "Epic" };
      const patch = async (
        headers: Record<string, string> = {},
      ): Promise<Response> => {
        const response = await fetch(url, {
          method: "PATCH",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify(edit),
        });
        return response;
      };

      const foreign = await patch({ origin: foreignOrigin });
      expect(foreign.status).toBe(403);

      const missingOrigin = await patch(crossSite);
      expect(missingOrigin.status).toBe(403);

      const sameOrigin = await patch({
        origin: new URL(dashboard.url).origin,
      });
      expect(sameOrigin.status).toBe(200);
      await expect(sameOrigin.json()).resolves.toMatchObject({
        orchestrationId: id,
        tags: ["Epic"],
      });

      const allowed = await patch();
      expect(allowed.status).toBe(200);
      await expect(allowed.json()).resolves.toMatchObject({
        orchestrationId: id,
        tags: ["Epic"],
      });
    } finally {
      await dashboard.close();
    }
  });
});
