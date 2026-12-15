import { execFileSync } from "node:child_process";
import { get } from "node:http";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { serverDiscoveryPath } from "@f10-io/kiln-orchestrator";
import { startServer } from "@f10-io/kiln-orchestrator/kiln/server/bootstrap";
import type { KilnServer } from "@f10-io/kiln-orchestrator/kiln/server/bootstrap";

// Ingest boots a real server and its dashboard plugins, so the default timeout
// is too tight when the suite runs in parallel.
vi.setConfig({ testTimeout: 30_000 });

// A CLI publishes to the server that owns the workspace. These tests pin the
// acceptance: a token-scoped plan/run/event reaches /api/state and the SSE
// stream, while a missing or foreign token and a malformed body are rejected.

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
  const root = await mkdtemp(join(tmpdir(), "kiln-ingest-"));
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
      startedAt: z.string(),
      finishedAt: z.string().optional(),
      iteration: z.number(),
      latestChanges: z.array(z.unknown()),
      events: z.array(z.unknown()),
    }),
  ),
  plans: z.array(z.object({ orchestrationId: z.string() })),
});

const stateOf = async (server: KilnServer) => {
  const response = await fetch(new URL("/api/state", server.url));
  return stateSchema.parse(await response.json());
};

const post = async (
  server: KilnServer,
  request: {
    readonly path: string;
    readonly body: unknown;
    readonly token?: string;
  },
): Promise<Response> =>
  fetch(new URL(request.path, server.url), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(request.token === undefined
        ? {}
        : { authorization: `Bearer ${request.token}` }),
    },
    body: JSON.stringify(request.body),
  });

const plan = {
  orchestrationId: "orch-1",
  name: "Orchestration",
  createdAt: "2026-12-01T00:00:00.000Z",
  globalPhases: ["planner"],
  taskPhases: ["implementer", "reviewer"],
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

const run = {
  runId: "run-a",
  label: "Run A",
  workspaceName: "ws",
  vcs: "git",
  startedAt: "2026-12-01T00:00:00.000Z",
  meta: {
    orchestrationId: "orch-1",
    orchestrationName: "Orchestration",
    phase: "implementer",
    taskKey: "task-a",
    wave: 1,
  },
};

interface SseReader {
  readonly readUntil: (needle: string) => Promise<string>;
  readonly close: () => void;
}

const openSse = async (server: KilnServer): Promise<SseReader> =>
  new Promise((resolve, reject) => {
    const request = get(new URL("/api/events", server.url), (response) => {
      const waiters: (() => void)[] = [];
      let buffer = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        buffer += chunk;
        for (const wake of waiters.splice(0)) {
          wake();
        }
      });
      const readUntil = async (needle: string): Promise<string> => {
        if (buffer.includes(needle)) {
          return buffer;
        }
        await new Promise<void>((_resolve) => {
          waiters.push(_resolve);
        });
        return readUntil(needle);
      };
      resolve({
        readUntil,
        close: () => {
          request.destroy();
        },
      });
    });
    request.on("error", reject);
  });

describe("kiln server ingest", () => {
  it("publishes a plan and serves it from /api/state", async () => {
    const world = await makeWorld();
    const server = await start(world);
    const { token } = await readEntry();

    const response = await post(server, {
      path: "/api/ingest/plan",
      body: plan,
      token,
    });

    expect(response.status).toBe(200);
    const state = await stateOf(server);
    expect(state.plans.map((entry) => entry.orchestrationId)).toContain(
      "orch-1",
    );
  });

  it("registers a run and folds lifecycle and agent events into it", async () => {
    const world = await makeWorld();
    const server = await start(world);
    const { token } = await readEntry();

    const registered = await post(server, {
      path: "/api/ingest/run",
      body: run,
      token,
    });
    const iteration = await post(server, {
      path: "/api/ingest/event",
      body: {
        type: "iteration_completed",
        runId: "run-a",
        iteration: 2,
        timestamp: "2026-12-01T00:01:00.000Z",
        changes: [
          {
            changeId: "c1",
            commitId: "c1",
            description: "change",
            empty: false,
            conflict: false,
            diffStat: "1 file",
          },
        ],
      },
      token,
    });
    const agent = await post(server, {
      path: "/api/ingest/event",
      body: {
        type: "agent",
        runId: "run-a",
        timestamp: "2026-12-01T00:02:00.000Z",
        event: { iteration: 3 },
      },
      token,
    });
    const completed = await post(server, {
      path: "/api/ingest/event",
      body: {
        type: "run_completed",
        runId: "run-a",
        timestamp: "2026-12-01T00:03:00.000Z",
      },
      token,
    });

    expect(registered.status).toBe(200);
    expect(iteration.status).toBe(200);
    expect(agent.status).toBe(200);
    expect(completed.status).toBe(200);
    const state = await stateOf(server);
    const entry = state.runs.find((candidate) => candidate.runId === "run-a");
    expect(entry?.status).toBe("completed");
    expect(entry?.iteration).toBe(3);
    expect(entry?.latestChanges).toHaveLength(1);
    expect(entry?.events).toHaveLength(1);
  });

  it("reopens a finished run when the same id starts again", async () => {
    const world = await makeWorld();
    const server = await start(world);
    const { token } = await readEntry();

    await post(server, { path: "/api/ingest/run", body: run, token });
    await post(server, {
      path: "/api/ingest/event",
      body: {
        type: "run_completed",
        runId: "run-a",
        timestamp: "2026-12-01T00:03:00.000Z",
      },
      token,
    });
    const restartedAt = "2026-12-01T01:00:00.000Z";
    const restarted = await post(server, {
      path: "/api/ingest/run",
      body: {
        ...run,
        startedAt: restartedAt,
        meta: { ...run.meta, phase: "merger", taskKey: undefined },
      },
      token,
    });

    expect(restarted.status).toBe(200);
    const state = await stateOf(server);
    const entry = state.runs.find((candidate) => candidate.runId === "run-a");
    expect(entry?.status).toBe("running");
    expect(entry?.startedAt).toBe(restartedAt);
    expect(entry?.finishedAt).toBeUndefined();
  });

  it("broadcasts an ingested run over the SSE stream", async () => {
    const world = await makeWorld();
    const server = await start(world);
    const { token } = await readEntry();
    const stream = await openSse(server);

    await post(server, { path: "/api/ingest/run", body: run, token });
    const chunk = await stream.readUntil('"runId":"run-a"');
    stream.close();

    expect(chunk).toContain("run_started");
  });

  it("rejects a missing or foreign token", async () => {
    const world = await makeWorld();
    const server = await start(world);

    const missing = await post(server, {
      path: "/api/ingest/plan",
      body: plan,
    });
    const foreign = await post(server, {
      path: "/api/ingest/plan",
      body: plan,
      token: "not-the-token",
    });

    expect(missing.status).toBe(401);
    expect(foreign.status).toBe(401);
  });

  it("rejects a malformed body", async () => {
    const world = await makeWorld();
    const server = await start(world);
    const { token } = await readEntry();

    const badPlan = await post(server, {
      path: "/api/ingest/plan",
      body: { name: "x" },
      token,
    });
    const badEvent = await post(server, {
      path: "/api/ingest/event",
      body: { type: "run_completed", runId: "run-a", timestamp: "not-a-date" },
      token,
    });

    expect(badPlan.status).toBe(400);
    expect(badEvent.status).toBe(400);
  });
});
