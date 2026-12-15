import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { serverDiscoveryPath } from "@f10-io/kiln-orchestrator";
import { createRemoteDashboard } from "@f10-io/kiln-orchestrator/kiln/client/dashboard";
import { startServer } from "@f10-io/kiln-orchestrator/kiln/server/bootstrap";
import type { KilnServer } from "@f10-io/kiln-orchestrator/kiln/server/bootstrap";

// Each server boots the dashboard plugins and a real listener, so the default
// timeout is too tight when the suite runs in parallel.
vi.setConfig({ testTimeout: 30_000 });

// Cross-component checks: two clients share one server, a server restart keeps
// what they published, and the CLI's orchestrate path picks the remote
// dashboard by default and the embedded one with --local.

const ROOT = join(import.meta.dirname, "..", "..");
const TSX = "tsx";
const DASHBOARD_URL = pathToFileURL(
  join(ROOT, "src", "OrchestrateServiceDashboard.ts"),
).href;
const CONFIG_URL = pathToFileURL(
  join(ROOT, "src", "orchestrate", "index.ts"),
).href;
const DISCOVERY_URL = pathToFileURL(
  join(ROOT, "src", "kiln", "server", "discovery.ts"),
).href;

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
  const root = await mkdtemp(join(tmpdir(), "kiln-integration-"));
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
  runs: z.array(z.object({ runId: z.string(), status: z.string() })),
  plans: z.array(z.object({ orchestrationId: z.string() })),
});

const stateOf = async (server: KilnServer) => {
  const response = await fetch(new URL("/api/state", server.url));
  return stateSchema.parse(await response.json());
};

const plan = (id: string) => ({
  orchestrationId: id,
  name: id,
  createdAt: "2026-12-01T00:00:00.000Z",
  globalPhases: ["planner"] as const,
  taskPhases: ["implementer"] as const,
  tasks: [],
});

const meta = (id: string) => ({
  orchestrationId: id,
  orchestrationName: id,
  phase: "implementer" as const,
});

describe("kiln server integration", () => {
  it("merges what two clients publish to one server", async () => {
    const world = await makeWorld();
    const server = await start(world);
    const entry = await readEntry();
    const first = createRemoteDashboard({
      url: entry.url,
      token: entry.token,
      cwd: world.cwd,
    });
    const second = createRemoteDashboard({
      url: entry.url,
      token: entry.token,
      cwd: world.cwd,
    });

    first.declarePlan(plan("orch-a"));
    first.createLoggingBridge("run-a", "Run A", meta("orch-a"));
    first.publish({
      type: "run_completed",
      runId: "run-a",
      timestamp: new Date("2026-12-01T00:01:00.000Z"),
    });
    second.declarePlan(plan("orch-b"));
    second.createLoggingBridge("run-b", "Run B", meta("orch-b"));
    second.publish({
      type: "run_completed",
      runId: "run-b",
      timestamp: new Date("2026-12-01T00:02:00.000Z"),
    });
    await first.flush();
    await second.flush();

    const state = await stateOf(server);
    expect(
      state.plans.map((item) => item.orchestrationId).toSorted(),
    ).toStrictEqual(["orch-a", "orch-b"]);
    expect(state.runs.map((item) => item.runId).toSorted()).toStrictEqual([
      "run-a",
      "run-b",
    ]);
  });

  it("keeps published state across a server restart", async () => {
    const world = await makeWorld();
    const server = await start(world);
    const entry = await readEntry();
    const client = createRemoteDashboard({
      url: entry.url,
      token: entry.token,
      cwd: world.cwd,
    });

    client.declarePlan(plan("orch-restart"));
    client.createLoggingBridge("run-restart", "Run", meta("orch-restart"));
    client.publish({
      type: "run_completed",
      runId: "run-restart",
      timestamp: new Date("2026-12-01T00:01:00.000Z"),
    });
    await client.flush();
    await server.close();
    servers.splice(servers.indexOf(server), 1);

    const restarted = await start(world);
    const state = await stateOf(restarted);

    expect(state.plans.map((item) => item.orchestrationId)).toContain(
      "orch-restart",
    );
    const run = state.runs.find((item) => item.runId === "run-restart");
    expect(run?.status).toBe("completed");
  });

  it("opens a remote dashboard by default and an embedded one with --local", async () => {
    const world = await makeWorld();
    const result = await runProbe(world);

    expect(result.server.hasFlush).toBe(true);
    expect(result.server.discovery).toBe(true);
    expect(result.local.hasFlush).toBe(false);
    expect(result.local.discovery).toBe(false);
  });
});

const PROBE = `
import { existsSync } from "node:fs";
import { Effect } from "effect";
const { openDashboard } = await import(process.env.DASHBOARD_URL);
const { resolveOrchestrateConfig } = await import(process.env.CONFIG_URL);
const { serverDiscoveryPath } = await import(process.env.DISCOVERY_URL);

const cwd = process.env.CWD;
const serverConfig = resolveOrchestrateConfig({ flags: { vcs: "git", port: 0 } });
const remote = await Effect.runPromise(openDashboard({ cwd }, serverConfig));
const server = {
  hasFlush: typeof remote.flush === "function",
  discovery: existsSync(serverDiscoveryPath()),
  url: remote.url,
};
remote.declarePlan({
  orchestrationId: "orch-probe",
  name: "orch-probe",
  createdAt: new Date().toISOString(),
  globalPhases: ["planner"],
  taskPhases: ["implementer"],
  tasks: [],
});
await remote.flush();
await remote.close();

const localConfig = resolveOrchestrateConfig({
  flags: { vcs: "git", port: 0, local: true },
});
const local = await Effect.runPromise(openDashboard({ cwd }, localConfig));
const embedded = {
  hasFlush: typeof local.flush === "function",
  discovery: existsSync(serverDiscoveryPath()),
  url: local.url,
};
await local.close();

process.stdout.write(JSON.stringify({ server, local: embedded }), () =>
  process.exit(0),
);
`;

const probeSchema = z.object({
  server: z.object({
    hasFlush: z.boolean(),
    discovery: z.boolean(),
    url: z.string(),
  }),
  local: z.object({
    hasFlush: z.boolean(),
    discovery: z.boolean(),
    url: z.string(),
  }),
});

const runProbe = async (world: World): Promise<z.infer<typeof probeSchema>> =>
  new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", TSX, "--input-type=module", "--eval", PROBE],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          DASHBOARD_URL,
          CONFIG_URL,
          DISCOVERY_URL,
          CWD: world.cwd,
          XDG_CONFIG_HOME: join(world.cwd, "..", "probe-config"),
          XDG_DATA_HOME: world.dataHome,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`Probe exited ${String(code)}: ${stderr}`));
        return;
      }
      resolve(probeSchema.parse(JSON.parse(stdout)));
    });
  });
