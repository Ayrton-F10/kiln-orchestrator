import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { serverDiscoveryPath } from "@f10-io/kiln-orchestrator";
import type { OrchestrationPlan } from "@f10-io/kiln-orchestrator";
import { createRemoteDashboard } from "@f10-io/kiln-orchestrator/kiln/client/dashboard";
import { startServer } from "@f10-io/kiln-orchestrator/kiln/server/bootstrap";
import type { KilnServer } from "@f10-io/kiln-orchestrator/kiln/server/bootstrap";

// The remote client posts to a real server, so the default timeout is too
// tight when the suite runs in parallel.
vi.setConfig({ testTimeout: 30_000 });

// The CLI keeps running the agent, but publishes to the server. These tests pin
// that the client's plan, run, lifecycle, agent and block updates reach the
// server, that its local mirror sees the same run, and that a dropped update is
// surfaced by `flush` rather than swallowed.

const roots: string[] = [];
const servers: KilnServer[] = [];

afterEach(async () => {
  await Promise.allSettled(
    servers.splice(0).map(async (server) => server.close()),
  );
  vi.unstubAllEnvs();
  await Promise.all(
    roots
      .splice(0)
      .map(async (root) => rm(root, { recursive: true, force: true })),
  );
});

interface World {
  readonly cwd: string;
  readonly dataHome: string;
}

const makeWorld = async (): Promise<World> => {
  const root = await mkdtemp(join(tmpdir(), "kiln-remote-"));
  roots.push(root);
  vi.stubEnv("XDG_CONFIG_HOME", join(root, "config"));
  const cwd = join(root, "repo");
  await mkdir(join(cwd, ".sandcastle"), { recursive: true });
  execFileSync("git", ["init", "-b", "main"], { cwd, stdio: "ignore" });
  execFileSync("git", ["commit", "--allow-empty", "-m", "init"], {
    cwd,
    stdio: "ignore",
  });
  return { cwd, dataHome: join(root, "data") };
};

const start = async (world: World): Promise<KilnServer> => {
  const server = await startServer({
    cwd: world.cwd,
    dataHome: world.dataHome,
    workspaceId: "ws",
    vcs: "git",
  });
  servers.push(server);
  return server;
};

const entrySchema = z.object({ url: z.string(), token: z.string() });

const readEntry = async (): Promise<z.infer<typeof entrySchema>> =>
  entrySchema.parse(JSON.parse(await readFile(serverDiscoveryPath(), "utf8")));

const stateSchema = z.object({
  runs: z.array(
    z.object({
      runId: z.string(),
      status: z.string(),
      iteration: z.number(),
      events: z.array(z.unknown()),
    }),
  ),
  plans: z.array(
    z.object({
      orchestrationId: z.string(),
      tasks: z.array(
        z.object({ key: z.string(), blocked: z.boolean().optional() }),
      ),
    }),
  ),
});

const stateOf = async (server: KilnServer) => {
  const response = await fetch(new URL("/api/state", server.url));
  return stateSchema.parse(await response.json());
};

const plan: OrchestrationPlan = {
  orchestrationId: "orch-1",
  name: "Orchestration",
  createdAt: "2026-12-01T00:00:00.000Z",
  globalPhases: ["planner"],
  taskPhases: ["implementer"],
  tasks: [
    {
      key: "task-a",
      title: "Task A",
      body: "Do A",
      branch: "task-a",
      acceptance: [],
      dependsOn: [],
      index: 1,
      wave: 1,
    },
  ],
};

const meta = {
  orchestrationId: "orch-1",
  orchestrationName: "Orchestration",
  phase: "implementer" as const,
  taskKey: "task-a",
  taskTitle: "Task A",
  wave: 1,
  taskIndex: 1,
};

describe("remote dashboard client", () => {
  it("publishes a plan, run, lifecycle, agent event and block to the server", async () => {
    const world = await makeWorld();
    const server = await start(world);
    const entry = await readEntry();
    const dashboard = createRemoteDashboard({
      url: entry.url,
      token: entry.token,
      cwd: world.cwd,
      vcs: "git",
    });

    dashboard.declarePlan(plan);
    const bridge = dashboard.createLoggingBridge("run-a", "Run A", meta);
    bridge.onAgentStreamEvent?.({
      type: "text",
      message: "hello",
      iteration: 2,
      timestamp: new Date("2026-12-01T00:01:00.000Z"),
    });
    dashboard.publish({
      type: "run_completed",
      runId: "run-a",
      timestamp: new Date("2026-12-01T00:02:00.000Z"),
    });
    dashboard.blockTask("orch-1", "task-a");
    await dashboard.flush();

    const state = await stateOf(server);
    const runEntry = state.runs.find(
      (candidate) => candidate.runId === "run-a",
    );
    const planEntry = state.plans.find(
      (candidate) => candidate.orchestrationId === "orch-1",
    );
    expect(runEntry?.status).toBe("completed");
    expect(runEntry?.iteration).toBe(2);
    expect(runEntry?.events).toHaveLength(1);
    expect(planEntry?.tasks[0]?.blocked).toBe(true);
    expect(dashboard.runs.get("run-a")?.status).toBe("completed");
  });

  it("surfaces a rejected update when the token is wrong", async () => {
    const world = await makeWorld();
    await start(world);
    const entry = await readEntry();
    const dashboard = createRemoteDashboard({
      url: entry.url,
      token: "not-the-token",
      cwd: world.cwd,
    });

    dashboard.declarePlan(plan);

    await expect(dashboard.flush()).rejects.toThrow(/could not accept/u);
  });

  it("flushes queued updates when it closes", async () => {
    const world = await makeWorld();
    const server = await start(world);
    const entry = await readEntry();
    const dashboard = createRemoteDashboard({
      url: entry.url,
      token: entry.token,
      cwd: world.cwd,
    });

    dashboard.declarePlan(plan);
    await dashboard.close();

    const state = await stateOf(server);
    expect(state.plans.map((candidate) => candidate.orchestrationId)).toContain(
      "orch-1",
    );
  });
});
