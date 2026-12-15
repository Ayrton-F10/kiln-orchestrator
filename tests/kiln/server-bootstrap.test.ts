import { execFileSync, spawn } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  clearServerDiscovery,
  serverDiscoveryPath,
} from "@f10-io/kiln-orchestrator";
import { startServer } from "@f10-io/kiln-orchestrator/kiln/server/bootstrap";
import type {
  KilnServer,
  StartServerOptions,
} from "@f10-io/kiln-orchestrator/kiln/server/bootstrap";
import { createWorkspaceStore } from "@f10-io/kiln-orchestrator/kiln/server/store";

// Starting a server spawns real dashboard plugins and an HTTP listener, so the
// default timeout is too tight when the suite runs in parallel.
vi.setConfig({ testTimeout: 30_000 });

// The bootstrap is the one entry point that owns a workspace's store. These
// tests boot a real server on an ephemeral port and pin the acceptance
// criteria: discovery and lock registration, health, live-reuse, stale
// takeover, one owner per store, and corrupt-store quarantine.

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
  const root = await mkdtemp(join(tmpdir(), "kiln-bootstrap-"));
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

const start = async (
  world: World,
  overrides: Partial<StartServerOptions> = {},
): Promise<KilnServer> => {
  const server = await startServer({
    cwd: world.cwd,
    dataHome: world.dataHome,
    workspaceId: "ws",
    vcs: "git",
    ...overrides,
  });
  servers.push(server);
  return server;
};

const storeDirectory = (world: World): string =>
  join(world.dataHome, "kiln", "server", "workspaces", "ws");

const entrySchema = z.object({
  url: z.string(),
  pid: z.number(),
  token: z.string(),
  generation: z.number(),
  startedAt: z.string(),
  version: z.string(),
});

const lockSchema = z.object({
  pid: z.number(),
  port: z.number(),
  token: z.string(),
  startedAt: z.string(),
  heartbeatAt: z.string(),
  version: z.string(),
});

const readEntry = async (): Promise<z.infer<typeof entrySchema>> =>
  entrySchema.parse(JSON.parse(await readFile(serverDiscoveryPath(), "utf8")));

const readLock = async (
  directory: string,
): Promise<z.infer<typeof lockSchema>> =>
  lockSchema.parse(
    JSON.parse(await readFile(join(directory, "lock.json"), "utf8")),
  );

const readStateError = async (server: KilnServer): Promise<string> => {
  const response = await fetch(new URL("/api/state", server.url));
  const parsed = z
    .object({ stateError: z.string().optional() })
    .parse(await response.json());
  return parsed.stateError ?? "";
};

/** A pid that is no longer running: a child that has just exited. */
const deadPid = async (): Promise<number> => {
  const child = spawn(process.execPath, ["--eval", "0"], { stdio: "ignore" });
  const { pid } = child;
  await new Promise<void>((resolve) => {
    child.once("exit", () => {
      resolve();
    });
  });
  if (pid === undefined) {
    throw new Error("Could not spawn a process for a dead pid.");
  }
  return pid;
};

/** The port a bound server listens on. */
const portOf = (server: Server): number => {
  const address = server.address();
  return typeof address === "object" && address !== null ? address.port : 0;
};

/** An ephemeral port, bound then released, for a start on a known address. */
const freePort = async (): Promise<number> => {
  const probe = createServer();
  await new Promise<void>((resolve) => {
    probe.listen(0, "127.0.0.1", resolve);
  });
  const port = portOf(probe);
  await new Promise<void>((resolve, reject) => {
    probe.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
  return port;
};

describe("kiln server bootstrap", () => {
  it("registers in discovery, takes the lock and serves UI, API and SSE", async () => {
    const world = await makeWorld();
    const server = await start(world);

    const entry = await readEntry();
    expect(entry.url).toBe(server.url);
    expect(entry.pid).toBe(process.pid);
    expect(entry.version).toBe(server.version);
    expect(entry.generation).toBe(server.generation);

    const lock = await readLock(server.directory);
    expect(lock.pid).toBe(process.pid);
    expect(lock.token).toBe(entry.token);
    expect(lock.port).toBe(Number(new URL(server.url).port));

    const root = await fetch(server.url);
    expect(root.status).toBe(200);
    expect(root.headers.get("content-type")).toContain("text/html");
    await root.body?.cancel();

    const state = await fetch(new URL("/api/state", server.url));
    expect(state.status).toBe(200);
    expect(state.headers.get("content-type")).toContain("application/json");
    await state.body?.cancel();

    const events = await fetch(new URL("/api/events", server.url));
    expect(events.status).toBe(200);
    expect(events.headers.get("content-type")).toContain("text/event-stream");
    await events.body?.cancel();
  });

  it("reports pid, version, generation and workspaces from GET /api/health", async () => {
    const world = await makeWorld();
    const server = await start(world, { version: "9.9.9" });

    const response = await fetch(new URL("/api/health", server.url));
    const health = z
      .object({
        pid: z.number(),
        version: z.string(),
        generation: z.number(),
        workspaces: z.array(z.object({ cwd: z.string(), label: z.string() })),
      })
      .parse(await response.json());

    expect(response.status).toBe(200);
    expect(health.pid).toBe(process.pid);
    expect(health.version).toBe("9.9.9");
    expect(health.generation).toBe(server.generation);
    expect(health.workspaces.map((workspace) => workspace.cwd)).toContain(
      world.cwd,
    );
  });

  it("reuses a live server instead of starting a second owner", async () => {
    const world = await makeWorld();
    const first = await start(world);

    const second = await start(world);

    expect(second.reused).toBe(true);
    expect(second.url).toBe(first.url);
    expect(second.store).toBeUndefined();
    // The lock still belongs to the first owner; the second took nothing.
    const lock = await readLock(first.directory);
    const current = await readEntry();
    expect(lock.token).toBe(current.token);
  });

  it("resolves two concurrent starts to one owner", async () => {
    const world = await makeWorld();

    const [a, b] = await Promise.all([start(world), start(world)]);

    const owners = [a, b].filter((server) => !server.reused);
    expect(owners).toHaveLength(1);
    const reused = [a, b].find((server) => server.reused);
    expect(reused?.url).toBe(owners[0]?.url);
  });

  it("takes over a stale discovery entry", async () => {
    const world = await makeWorld();
    await mkdir(dirname(serverDiscoveryPath()), { recursive: true });
    await writeFile(
      serverDiscoveryPath(),
      JSON.stringify({
        url: "http://127.0.0.1:1",
        pid: 999_999,
        token: "stale-token",
        generation: 4,
        startedAt: "2020-01-01T00:00:00.000Z",
        version: "0.0.1",
      }),
      "utf8",
    );

    const server = await start(world);

    expect(server.reused).toBe(false);
    expect(server.generation).toBe(5);
    const entry = await readEntry();
    expect(entry.pid).toBe(process.pid);
    expect(entry.generation).toBe(5);
    expect(entry.token).not.toBe("stale-token");
  });

  it("takes over a stale lock", async () => {
    const world = await makeWorld();
    const directory = storeDirectory(world);
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, "lock.json"),
      JSON.stringify({
        pid: await deadPid(),
        port: 1111,
        token: "stale-token",
        startedAt: "2020-01-01T00:00:00.000Z",
        version: "0.0.1",
      }),
      "utf8",
    );

    const server = await start(world);

    expect(server.reused).toBe(false);
    const lock = await readLock(directory);
    expect(lock.pid).toBe(process.pid);
    expect(lock.token).not.toBe("stale-token");
  });

  it("reuses the lock owner when discovery is missing", async () => {
    const world = await makeWorld();
    const first = await start(world);
    await clearServerDiscovery();

    const second = await start(world);

    expect(second.reused).toBe(true);
    expect(second.url).toBe(first.url);
    expect(second.store).toBeUndefined();
  });

  it("reuses a fixed-port lock owner without binding its port", async () => {
    const world = await makeWorld();
    const first = await start(world);
    const port = Number(new URL(first.url).port);
    // With discovery missing, the fixed-port start reaches the lock. The live
    // owner holds the port, so the start must reuse it without binding — a
    // bind-before-lock start would collide with the owner's socket instead.
    await clearServerDiscovery();

    const second = await start(world, { port });

    expect(second.reused).toBe(true);
    expect(second.url).toBe(first.url);
    expect(second.store).toBeUndefined();
  });

  it("releases the lock when a fixed port cannot be bound", async () => {
    const world = await makeWorld();
    // An unrelated server holds the fixed port, so the lock is taken and then
    // the bind fails.
    const blocker = createServer();
    await new Promise<void>((resolve) => {
      blocker.listen(0, "127.0.0.1", resolve);
    });
    const port = portOf(blocker);
    try {
      await expect(start(world, { port })).rejects.toThrow(/server/u);
    } finally {
      await new Promise<void>((resolve) => {
        blocker.close(() => {
          resolve();
        });
      });
    }
    // The failed start released the lock it took before binding, so the store
    // is not left locked by a server that never served.
    await expect(
      readFile(join(storeDirectory(world), "lock.json"), "utf8"),
    ).rejects.toThrow("ENOENT");
  });

  it("refreshes the lock heartbeat while it owns the store", async () => {
    const world = await makeWorld();
    const server = await start(world, { heartbeatMs: 40 });
    const before = await readLock(server.directory);

    await vi.waitFor(
      async () => {
        const after = await readLock(server.directory);
        expect(Date.parse(after.heartbeatAt)).toBeGreaterThan(
          Date.parse(before.heartbeatAt),
        );
      },
      { timeout: 3000, interval: 25 },
    );
  });

  it("stops serving and reports loss when the lock can no longer be refreshed", async () => {
    const world = await makeWorld();
    const server = await start(world, { heartbeatMs: 10 });
    const lockPath = join(server.directory, "lock.json");
    // Replace the lock with a directory: a refresh can no longer read it, so it
    // fails rather than returning a definitive "lost". The server must retry
    // and then stop, not silently keep serving a store it can no longer prove
    // it owns.
    await rm(lockPath, { force: true });
    await mkdir(lockPath, { recursive: true });

    const lost = await server.lost;
    expect(lost.message).toMatch(/store lock/u);

    await expect(fetch(server.url)).rejects.toThrow(/fetch failed/u);
  });

  it("releases the lock and clears discovery on close", async () => {
    const world = await makeWorld();
    const server = await start(world);

    await server.close();

    await expect(
      readFile(join(server.directory, "lock.json"), "utf8"),
    ).rejects.toThrow("ENOENT");
    await expect(readFile(serverDiscoveryPath(), "utf8")).rejects.toThrow(
      "ENOENT",
    );
  });

  it("stops serving and reports loss when the lock is taken over", async () => {
    const world = await makeWorld();
    // The heartbeat interval leaves room to take the lock before the first
    // tick, so the loss is observed deterministically.
    const server = await start(world, { heartbeatMs: 250 });
    const { url } = server;

    // Another server takes the lock: the next refresh finds a lock with a
    // different token and must stop serving rather than run on with a store it
    // no longer owns.
    await writeFile(
      join(server.directory, "lock.json"),
      JSON.stringify({
        pid: process.pid,
        port: 1,
        token: "another-owner",
        startedAt: "2026-01-01T00:00:00.000Z",
        heartbeatAt: "2026-01-01T00:00:00.000Z",
        version: "0.0.1",
      }),
      "utf8",
    );

    const lost = await server.lost;
    expect(lost.message).toMatch(/lock/u);

    // The dashboard is closed, so the URL it advertised no longer serves.
    await expect(fetch(url)).rejects.toThrow(/fetch failed/u);
  });

  it("close is idempotent and a new server keeps its discovery entry", async () => {
    const world = await makeWorld();
    const server = await start(world);
    const firstEntry = await readEntry();
    const firstToken = firstEntry.token;

    // Two callers close at once: both settle on one shutdown.
    const closed = await Promise.all([server.close(), server.close()]);
    expect(closed).toHaveLength(2);

    await expect(
      readFile(join(server.directory, "lock.json"), "utf8"),
    ).rejects.toThrow("ENOENT");
    await expect(readFile(serverDiscoveryPath(), "utf8")).rejects.toThrow(
      "ENOENT",
    );

    // The slot is free: a fresh server starts, owns the store, and registers
    // its own discovery entry.
    const next = await start(world);
    expect(next.reused).toBe(false);
    const entry = await readEntry();
    expect(entry.url).toBe(next.url);
    expect(entry.token).not.toBe(firstToken);
  });

  it("does not clear a discovery entry a successor now owns", async () => {
    const world = await makeWorld();
    const first = await start(world);
    // A successor in the same process — so sharing the first server's pid —
    // takes over the lock and writes its own discovery entry.
    const successor = {
      pid: process.pid,
      port: 1,
      token: "successor-token",
      startedAt: "2026-01-01T00:00:00.000Z",
      heartbeatAt: "2026-01-01T00:00:00.000Z",
      version: "0.0.1",
    };
    await writeFile(
      serverDiscoveryPath(),
      JSON.stringify({
        url: "http://127.0.0.1:1/",
        pid: process.pid,
        token: successor.token,
        generation: first.generation + 1,
        startedAt: successor.startedAt,
        version: successor.version,
      }),
      "utf8",
    );
    await writeFile(
      join(first.directory, "lock.json"),
      JSON.stringify(successor),
      "utf8",
    );

    // Two concurrent closes of the first must leave the successor's entries be:
    // only the token distinguishes same-process owners.
    await Promise.all([first.close(), first.close()]);

    const entry = await readEntry();
    expect(entry.token).toBe("successor-token");
    await expect(readLock(first.directory)).resolves.toMatchObject({
      token: "successor-token",
    });
  });

  it("derives the store and lock from one resolved data root", async () => {
    const world = await makeWorld();
    const otherRoot = join(dirname(world.dataHome), "other-data");
    vi.stubEnv("XDG_DATA_HOME", world.dataHome);
    // A stale entry makes discovery probe, so the probe runs after the data
    // root is resolved but before the store is opened.
    await mkdir(dirname(serverDiscoveryPath()), { recursive: true });
    await writeFile(
      serverDiscoveryPath(),
      JSON.stringify({
        url: "http://127.0.0.1:1",
        pid: 999_999,
        token: "stale-token",
        generation: 4,
        startedAt: "2020-01-01T00:00:00.000Z",
        version: "0.0.1",
      }),
      "utf8",
    );

    const server = await startServer({
      cwd: world.cwd,
      workspaceId: "ws",
      vcs: "git",
      healthProbe: async () => {
        // The environment changes between resolution and opening the store.
        vi.stubEnv("XDG_DATA_HOME", otherRoot);
        return undefined;
      },
    });
    servers.push(server);

    expect(server.directory).toBe(storeDirectory(world));
    expect(server.store?.directory).toBe(storeDirectory(world));
    expect(server.store?.directory.startsWith(otherRoot)).toBe(false);
    await expect(readLock(server.directory)).resolves.toMatchObject({
      pid: process.pid,
    });
  });

  it("quarantines a corrupt store and surfaces it in the dashboard", async () => {
    const world = await makeWorld();
    const seeded = await createWorkspaceStore({
      workspaceId: "ws",
      writer: "seed",
      dataHome: world.dataHome,
    });
    await seeded.append({
      kind: "run",
      run: {
        runId: "run-a",
        label: "Run A",
        startedAt: "2026-12-01T00:00:00.000Z",
      },
    });
    await seeded.close();
    const databasePath = join(seeded.directory, "store.db");
    await Promise.all(
      [`${databasePath}-wal`, `${databasePath}-shm`].map(async (sidecar) => {
        await rm(sidecar, { force: true });
      }),
    );
    const tampered = "this is not a sqlite database";
    await writeFile(databasePath, tampered, "utf8");

    const server = await start(world);

    await expect(readStateError(server)).resolves.toContain("preserved");
    const names = await readdir(seeded.directory);
    const corrupt = names.find((name) => name.startsWith("store.corrupt-"));
    expect(corrupt).toBeDefined();
    // The corrupt database is preserved byte-for-byte, not replaced.
    await expect(
      readFile(join(seeded.directory, String(corrupt)), "utf8"),
    ).resolves.toBe(tampered);
  });

  it("imports the legacy dashboard state on first start", async () => {
    const world = await makeWorld();
    await writeFile(
      join(world.cwd, ".sandcastle", "dashboard-state.json"),
      JSON.stringify({
        version: 1,
        generation: 3,
        writer: "legacy",
        runs: [
          {
            runId: "legacy-run",
            label: "Legacy",
            startedAt: "2026-12-01T00:00:00.000Z",
            status: "completed",
            iteration: 0,
          },
        ],
        plans: [],
        orchestrationHistory: [],
        launches: [],
        history: [],
        graph: [],
        activeOrchestrations: [],
      }),
      "utf8",
    );

    const server = await start(world);

    expect(server.store?.state.runs.map((run) => run["runId"])).toContain(
      "legacy-run",
    );
    expect(server.store?.hasImported("legacy-dashboard-state")).toBe(true);
  });

  it("fails a fixed-port start when the lock cannot be taken and leaves it free", async () => {
    const world = await makeWorld();
    const port = await freePort();
    // A regular file where the store's data directory should be: a fixed port
    // is known up front, so the lock is taken before binding and fails here
    // rather than after the socket has already been bound.
    await writeFile(world.dataHome, "not a directory", "utf8");

    await expect(start(world, { port })).rejects.toThrow(/lock/u);

    // The failure touched neither the port nor the store: a retry succeeds on
    // the same port.
    await rm(world.dataHome, { force: true });
    const restarted = await start(world, { port });
    expect(new URL(restarted.url).port).toBe(String(port));
  });

  it("closes the dashboard when discovery can no longer be written", async () => {
    const world = await makeWorld();
    const port = await freePort();
    // A regular file where the `kiln` config directory should be: the lock is
    // taken and the dashboard starts, then writing the discovery entry fails.
    const kilnConfig = dirname(serverDiscoveryPath());
    await mkdir(dirname(kilnConfig), { recursive: true });
    await writeFile(kilnConfig, "not a directory", "utf8");

    await expect(start(world, { port })).rejects.toThrow(/discovery/u);

    // Closing the dashboard released the server it owned, so the port is free.
    await rm(kilnConfig, { force: true });
    const restarted = await start(world, { port });
    expect(new URL(restarted.url).port).toBe(String(port));
  });
});
