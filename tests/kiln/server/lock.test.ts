import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// Each test spawns a real Node process, so the default 5s timeout is too tight
// when the whole suite runs in parallel.
vi.setConfig({ testTimeout: 30_000 });

// The server lock is fork-owned and not yet part of the package's public API,
// so `tests/` cannot import it. Like tests/kiln/supervision.test.ts, this
// drives it the way the future server will: it runs the module in a real Node
// process through tsx and observes what it writes. The module is reached by an
// absolute file URL, never by a relative import into src/.

const ROOT = join(import.meta.dirname, "..", "..", "..");
const TSX = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
const MODULE_URL = pathToFileURL(
  join(ROOT, "src", "kiln", "server", "lock.ts"),
).href;

const MODULE_COMMAND = "KILN_SERVER_LOCK_COMMAND";
const MODULE_PATH = "KILN_SERVER_LOCK_MODULE";

const PROBE = `
import { Effect } from "effect";
import { NodeFileSystem } from "@effect/platform-node";
const moduleUrl = process.env.${MODULE_PATH};
const { acquireServerLock, refreshServerLock, releaseServerLock } =
  await import(moduleUrl);
const command = JSON.parse(process.env.${MODULE_COMMAND});
const program =
  command.op === "acquire"
    ? acquireServerLock(command.options)
    : command.op === "refresh"
      ? refreshServerLock(command.options)
      : releaseServerLock(command.options);
const exit = await Effect.runPromiseExit(
  program.pipe(Effect.provide(NodeFileSystem.layer)),
);
process.stdout.write(
  JSON.stringify(
    exit._tag === "Success"
      ? { ok: true, value: exit.value ?? null }
      : { ok: false, error: String(exit.cause) },
  ),
);
if (typeof command.holdMs === "number") {
  await new Promise((resolve) => setTimeout(resolve, command.holdMs));
}
`;

const lockFileSchema = z.object({
  pid: z.number(),
  port: z.number(),
  token: z.string(),
  startedAt: z.string(),
  heartbeatAt: z.string().optional(),
  version: z.string(),
});

const acquisitionSchema = z.object({
  status: z.enum(["acquired", "owned"]),
  lock: lockFileSchema,
});

const refreshResultSchema = z.enum(["refreshed", "lost"]);

const probeResultSchema = z.object({
  ok: z.boolean(),
  value: z.unknown().optional(),
  error: z.string().optional(),
});

type Acquisition = z.infer<typeof acquisitionSchema>;
type RawLockFile = z.infer<typeof lockFileSchema>;
type LockFile = Omit<RawLockFile, "heartbeatAt"> & {
  readonly heartbeatAt: string;
};

const parseJson = (text: string): unknown => JSON.parse(text);

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots
      .splice(0)
      .map(async (root) => rm(root, { recursive: true, force: true })),
  );
});

const makeDataDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "kiln-server-lock-"));
  roots.push(dir);
  return dir;
};

interface ProbeRun {
  readonly stdout: string;
  readonly stderr: string;
}

const runProbe = async (command: unknown): Promise<ProbeRun> =>
  new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", TSX, "--input-type=module", "--eval", PROBE],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          [MODULE_PATH]: MODULE_URL,
          [MODULE_COMMAND]: JSON.stringify(command),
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
    child.on("close", () => {
      resolve({ stdout, stderr });
    });
  });

const probe = async (
  command: unknown,
): Promise<z.infer<typeof probeResultSchema>> => {
  const { stdout, stderr } = await runProbe(command);
  const parsed = probeResultSchema.safeParse(parseJson(stdout));
  if (!parsed.success) {
    throw new Error(`The lock probe failed: ${stderr || stdout}`);
  }
  return parsed.data;
};

const acquire = async (options: {
  readonly dataDir: string;
  readonly port: number;
  readonly token: string;
  readonly version: string;
  readonly staleMs?: number;
  readonly holdMs?: number;
}): Promise<Acquisition> => {
  const { holdMs, ...lockOptions } = options;
  const result = await probe({ op: "acquire", options: lockOptions, holdMs });
  expect(result.ok).toBe(true);
  return acquisitionSchema.parse(result.value);
};

const refresh = async (options: {
  readonly dataDir: string;
  readonly token: string;
}): Promise<z.infer<typeof refreshResultSchema>> => {
  const result = await probe({ op: "refresh", options });
  expect(result.ok).toBe(true);
  return refreshResultSchema.parse(result.value);
};

const release = async (options: {
  readonly dataDir: string;
  readonly token: string;
}): Promise<void> => {
  const result = await probe({ op: "release", options });
  expect(result.ok).toBe(true);
};

const readLockFile = async (dataDir: string): Promise<LockFile> => {
  const raw = lockFileSchema.parse(
    parseJson(await readFile(join(dataDir, "lock.json"), "utf8")),
  );
  return { ...raw, heartbeatAt: raw.heartbeatAt ?? raw.startedAt };
};

const writeLockFile = async (
  dataDir: string,
  lock: Omit<LockFile, "heartbeatAt"> & { readonly heartbeatAt?: string },
): Promise<void> =>
  writeFile(join(dataDir, "lock.json"), JSON.stringify(lock), "utf8");

/** A pid that is no longer running: a child that has just exited. */
const deadPid = async (): Promise<number> => {
  const child = spawn(process.execPath, ["--eval", "0"], { stdio: "ignore" });
  const { pid } = child;
  await once(child, "exit");
  if (pid === undefined) {
    throw new Error("Could not spawn a process for a dead pid.");
  }
  return pid;
};

describe("server lock", () => {
  it("acquires an absent lock and records the owner", async () => {
    const dataDir = await makeDataDir();

    const acquired = await acquire({
      dataDir,
      port: 4321,
      token: "token-a",
      version: "1.2.3",
    });

    expect(acquired.status).toBe("acquired");
    const lock = await readLockFile(dataDir);
    expect(lock.pid).toBeGreaterThan(0);
    expect(lock.port).toBe(4321);
    expect(lock.token).toBe("token-a");
    expect(lock.version).toBe("1.2.3");
    expect(lock.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/u);
    expect(lock.heartbeatAt).toMatch(/^\d{4}-\d{2}-\d{2}T/u);
  });

  it("reuses a lock owned by a live server and does not overwrite it", async () => {
    const dataDir = await makeDataDir();
    await writeLockFile(dataDir, {
      pid: process.pid,
      port: 1111,
      token: "live-owner",
      startedAt: new Date().toISOString(),
      version: "0.0.1",
    });

    const result = await acquire({
      dataDir,
      port: 2222,
      token: "newcomer",
      version: "0.0.2",
    });

    expect(result.status).toBe("owned");
    expect(result.lock.token).toBe("live-owner");
    const lock = await readLockFile(dataDir);
    expect(lock.token).toBe("live-owner");
    expect(lock.port).toBe(1111);
  });

  it("reuses a live owner whose start time is old but whose heartbeat is fresh", async () => {
    const dataDir = await makeDataDir();
    await writeLockFile(dataDir, {
      pid: process.pid,
      port: 1111,
      token: "heartbeat-owner",
      startedAt: new Date(Date.now() - 3_600_000).toISOString(),
      heartbeatAt: new Date().toISOString(),
      version: "0.0.1",
    });

    const result = await acquire({
      dataDir,
      port: 2222,
      token: "newcomer",
      version: "0.0.2",
    });

    expect(result.status).toBe("owned");
    expect(result.lock.token).toBe("heartbeat-owner");
    const lock = await readLockFile(dataDir);
    expect(lock.token).toBe("heartbeat-owner");
  });

  it("takes over a lock whose owner is dead", async () => {
    const dataDir = await makeDataDir();
    await writeLockFile(dataDir, {
      pid: await deadPid(),
      port: 1111,
      token: "dead-owner",
      startedAt: new Date().toISOString(),
      version: "0.0.1",
    });

    const result = await acquire({
      dataDir,
      port: 2222,
      token: "newcomer",
      version: "0.0.2",
    });

    expect(result.status).toBe("acquired");
    const lock = await readLockFile(dataDir);
    expect(lock.token).toBe("newcomer");
    expect(lock.port).toBe(2222);
  });

  it("takes over a lock whose heartbeat is older than the staleness window", async () => {
    const dataDir = await makeDataDir();
    await writeLockFile(dataDir, {
      pid: process.pid,
      port: 1111,
      token: "stale-owner",
      startedAt: new Date(Date.now() - 3_600_000).toISOString(),
      version: "0.0.1",
    });

    const result = await acquire({
      dataDir,
      port: 2222,
      token: "newcomer",
      version: "0.0.2",
      staleMs: 1000,
    });

    expect(result.status).toBe("acquired");
    const lock = await readLockFile(dataDir);
    expect(lock.token).toBe("newcomer");
  });

  it("treats a malformed lock file as stale", async () => {
    const dataDir = await makeDataDir();
    await writeFile(join(dataDir, "lock.json"), "{ this is not a lock", "utf8");

    const result = await acquire({
      dataDir,
      port: 2222,
      token: "newcomer",
      version: "0.0.2",
    });

    expect(result.status).toBe("acquired");
    const lock = await readLockFile(dataDir);
    expect(lock.token).toBe("newcomer");
  });

  it("takes over a stale lock exactly once when two servers race", async () => {
    const dataDir = await makeDataDir();
    await writeLockFile(dataDir, {
      pid: await deadPid(),
      port: 1111,
      token: "dead-owner",
      startedAt: new Date().toISOString(),
      version: "0.0.1",
    });

    const [a, b] = await Promise.all([
      acquire({
        dataDir,
        port: 1111,
        token: "server-a",
        version: "0.0.2",
        holdMs: 400,
      }),
      acquire({
        dataDir,
        port: 2222,
        token: "server-b",
        version: "0.0.2",
        holdMs: 400,
      }),
    ]);

    expect([a.status, b.status].toSorted()).toStrictEqual([
      "acquired",
      "owned",
    ]);
  });

  it("refreshes the heartbeat of a lock it owns", async () => {
    const dataDir = await makeDataDir();
    const oldIso = new Date(Date.now() - 3_600_000).toISOString();
    await writeLockFile(dataDir, {
      pid: process.pid,
      port: 1111,
      token: "token-a",
      startedAt: oldIso,
      heartbeatAt: oldIso,
      version: "0.0.1",
    });

    const outcome = await refresh({ dataDir, token: "token-a" });

    expect(outcome).toBe("refreshed");
    const lock = await readLockFile(dataDir);
    expect(Date.parse(lock.heartbeatAt)).toBeGreaterThan(Date.parse(oldIso));
    expect(lock.startedAt).toBe(oldIso);
    expect(lock.pid).toBe(process.pid);
    expect(lock.token).toBe("token-a");
  });

  it("reports a lost lock when another token owns it", async () => {
    const dataDir = await makeDataDir();
    await writeLockFile(dataDir, {
      pid: process.pid,
      port: 1111,
      token: "other-server",
      startedAt: new Date().toISOString(),
      version: "0.0.1",
    });

    const outcome = await refresh({ dataDir, token: "our-token" });

    expect(outcome).toBe("lost");
    const lock = await readLockFile(dataDir);
    expect(lock.token).toBe("other-server");
  });

  it("removes the lock file on release", async () => {
    const dataDir = await makeDataDir();
    await acquire({
      dataDir,
      port: 4321,
      token: "token-a",
      version: "1.0.0",
    });

    await release({ dataDir, token: "token-a" });

    await expect(readFile(join(dataDir, "lock.json"), "utf8")).rejects.toThrow(
      "ENOENT",
    );
  });

  it("leaves a lock another server took over on a late release", async () => {
    const dataDir = await makeDataDir();
    await writeLockFile(dataDir, {
      pid: 4242,
      port: 1111,
      token: "other-server",
      startedAt: new Date().toISOString(),
      version: "0.0.1",
    });

    await release({ dataDir, token: "our-token" });

    const lock = await readLockFile(dataDir);
    expect(lock.token).toBe("other-server");
  });

  it("does not delete the lock while another process holds the takeover guard", async () => {
    const dataDir = await makeDataDir();
    await acquire({
      dataDir,
      port: 4321,
      token: "token-a",
      version: "1.0.0",
    });
    await writeFile(
      join(dataDir, "lock.json.takeover"),
      JSON.stringify({
        pid: process.pid,
        token: "concurrent-takeover",
        at: Date.now(),
      }),
      "utf8",
    );

    await release({ dataDir, token: "token-a" });

    const lock = await readLockFile(dataDir);
    expect(lock.token).toBe("token-a");
  });

  it("leaves the lock in place when it cannot be read on release", async () => {
    const dataDir = await makeDataDir();
    await mkdir(join(dataDir, "lock.json"));

    await release({ dataDir, token: "token-a" });

    const lockStat = await stat(join(dataDir, "lock.json"));
    expect(lockStat.isDirectory()).toBe(true);
  });

  it.skipIf(process.platform === "win32")(
    "creates the lock file readable only by its owner",
    async () => {
      const dataDir = await makeDataDir();
      await acquire({
        dataDir,
        port: 4321,
        token: "token-a",
        version: "1.0.0",
      });

      const lockStat = await stat(join(dataDir, "lock.json"));
      expect(lockStat.mode % 0o1000).toBe(0o600);
    },
  );
});
