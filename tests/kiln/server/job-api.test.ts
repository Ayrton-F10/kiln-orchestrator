import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { z } from "zod";
import { serverDiscoveryPath } from "@ai-hero/sandcastle";
import { createWorkspaceStore } from "@ai-hero/sandcastle/kiln/server/store";
import { startServer } from "@ai-hero/sandcastle/kiln/server/bootstrap";
import type { KilnServer } from "@ai-hero/sandcastle/kiln/server/bootstrap";

// Each server boots the dashboard plugins and a real listener.
vi.setConfig({ testTimeout: 30_000 });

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
  const root = await mkdtemp(join(tmpdir(), "kiln-job-api-"));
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

interface FakeExit {
  readonly code: number | null;
  readonly signal: string | null;
}

/** A worker the test drives by hand: it records signals and exits on demand. */
class FakeWorker {
  readonly kills: string[] = [];
  readonly pid: number;
  readonly stubborn: boolean;
  private readonly emitter = new EventTarget();
  private lastExit: FakeExit = { code: null, signal: null };
  readonly exited: Promise<FakeExit>;

  constructor(pid: number, stubborn = false) {
    this.pid = pid;
    this.stubborn = stubborn;
    this.exited = once(this.emitter, "exit").then(() => this.lastExit);
  }

  exit(exit: FakeExit): void {
    this.lastExit = exit;
    this.emitter.dispatchEvent(new Event("exit"));
  }

  kill(signal: NodeJS.Signals): void {
    this.kills.push(signal);
    if (signal === "SIGKILL" || (signal === "SIGTERM" && !this.stubborn)) {
      this.exit({ code: null, signal });
    }
  }

  get handle(): {
    readonly pid: number;
    readonly exited: Promise<FakeExit>;
    readonly kill: (signal: NodeJS.Signals) => void;
  } {
    return {
      pid: this.pid,
      exited: this.exited,
      kill: (signal) => {
        this.kill(signal);
      },
    };
  }
}

interface FakeSpawner {
  readonly spawner: {
    spawn: (job: unknown) => {
      readonly handle: FakeWorker["handle"];
      readonly logFile: string;
    };
  };
  readonly workers: FakeWorker[];
}

const makeSpawner = (stubborn = false): FakeSpawner => {
  const workers: FakeWorker[] = [];
  return {
    workers,
    spawner: {
      spawn: () => {
        const worker = new FakeWorker(1000 + workers.length, stubborn);
        workers.push(worker);
        return { handle: worker.handle, logFile: "/tmp/kiln-job.log" };
      },
    },
  };
};

const start = async (
  world: World,
  fake: FakeSpawner,
): Promise<KilnServer> => {
  const server = await startServer({
    cwd: world.cwd,
    dataHome: world.dataHome,
    workspaceId: "ws",
    vcs: "git",
    jobSpawner: fake.spawner,
  });
  servers.push(server);
  return server;
};

const token = async (): Promise<string> =>
  z
    .object({ token: z.string() })
    .parse(JSON.parse(await readFile(serverDiscoveryPath(), "utf8"))).token;

const api = async (
  server: KilnServer,
  path: string,
  init?: RequestInit,
): Promise<Response> => {
  const bearer = await token();
  const headers = new Headers(init?.headers);
  headers.set("authorization", `Bearer ${bearer}`);
  return fetch(new URL(path, server.url), { ...init, headers });
};

const submit = async (
  server: KilnServer,
  cwd: string,
): Promise<Response> =>
  api(server, "/api/jobs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cwd, taskFile: "task.md", flags: { agents: 1 } }),
  });

const submitted = z.object({
  id: z.string(),
  status: z.string(),
  orchestrationId: z.string(),
});

type Submitted = z.infer<typeof submitted>;

/** Submit a job and return its summary. */
const submitJob = async (
  server: KilnServer,
  cwd: string,
): Promise<Submitted> => {
  const response = await submit(server, cwd);
  return submitted.parse(await response.json());
};

const detail = z.object({
  job: z.object({ id: z.string(), status: z.string() }),
  lease: z
    .object({ token: z.string(), owner: z.object({ pid: z.number() }) })
    .optional(),
  attempts: z.array(z.object({ attempt: z.number(), status: z.string() })),
});

type Detail = z.infer<typeof detail>;

const readJob = async (server: KilnServer, id: string): Promise<Detail> => {
  const response = await api(server, `/api/jobs/${id}`);
  return detail.parse(await response.json());
};

const isTerminal = (status: string): boolean =>
  ["succeeded", "failed", "cancelled", "dead_letter"].includes(status);

const waitForTerminal = async (
  server: KilnServer,
  id: string,
): Promise<Detail> =>
  vi.waitFor(
    async () => {
      const current = await readJob(server, id);
      if (!isTerminal(current.job.status)) {
        throw new Error(`job ${id} is ${current.job.status}`);
      }
      return current;
    },
    { timeout: 20_000, interval: 10 },
  );

test("submits a job, refuses a second one in the workspace, and lists it", async () => {
  const world = await makeWorld();
  const server = await start(world, makeSpawner());

  const response = await submit(server, world.cwd);
  expect(response.status).toBe(202);
  const job = submitted.parse(await response.json());
  expect(job.status).toBe("running");
  expect(job.orchestrationId).toBe(job.id);

  const second = await submit(server, world.cwd);
  expect(second.status).toBe(409);

  const listResponse = await api(server, "/api/jobs");
  const list = z
    .object({ jobs: z.array(z.object({ id: z.string() })) })
    .parse(await listResponse.json());
  expect(list.jobs.map((entry) => entry.id)).toStrictEqual([job.id]);
});

test("rejects a job for another workspace", async () => {
  const world = await makeWorld();
  const server = await start(world, makeSpawner());
  const response = await submit(server, join(world.cwd, "elsewhere"));
  expect(response.status).toBe(400);
});

test("settles a job as succeeded when its worker exits 0", async () => {
  const world = await makeWorld();
  const fake = makeSpawner();
  const server = await start(world, fake);
  const job = await submitJob(server, world.cwd);

  const [worker] = fake.workers;
  expect(worker).toBeDefined();
  worker?.exit({ code: 0, signal: null });

  const settled = await waitForTerminal(server, job.id);
  expect(settled.job.status).toBe("succeeded");
  expect(settled.lease).toBeUndefined();
  expect(settled.attempts.map((attempt) => attempt.status)).toStrictEqual([
    "succeeded",
  ]);
});

test("settles a failed job, then retries it as a second attempt", async () => {
  const world = await makeWorld();
  const fake = makeSpawner();
  const server = await start(world, fake);
  const job = await submitJob(server, world.cwd);

  const [firstWorker] = fake.workers;
  firstWorker?.exit({ code: 1, signal: null });
  const failed = await waitForTerminal(server, job.id);
  expect(failed.job.status).toBe("failed");

  const retry = await api(server, `/api/jobs/${job.id}/retry`, {
    method: "POST",
  });
  expect(retry.status).toBe(202);
  expect(fake.workers).toHaveLength(2);
  const [, retryWorker] = fake.workers;
  retryWorker?.exit({ code: 0, signal: null });

  const retried = await waitForTerminal(server, job.id);
  expect(retried.job.status).toBe("succeeded");
  expect(retried.attempts.map((attempt) => attempt.status)).toStrictEqual([
    "failed",
    "succeeded",
  ]);

  const rerun = await api(server, `/api/jobs/${job.id}/rerun`, {
    method: "POST",
  });
  expect(rerun.status).toBe(202);
  const rerunJob = submitted.parse(await rerun.json());
  expect(rerunJob.id).not.toBe(job.id);
});

test("aborts a job: signals the worker group and marks it cancelled", async () => {
  const world = await makeWorld();
  const fake = makeSpawner();
  const server = await start(world, fake);
  const job = await submitJob(server, world.cwd);
  const [worker] = fake.workers;

  const abort = await api(server, `/api/jobs/${job.id}/abort`, {
    method: "POST",
  });
  expect(abort.status).toBe(202);
  expect(worker?.kills).toContain("SIGTERM");

  worker?.exit({ code: null, signal: "SIGTERM" });
  const cancelled = await waitForTerminal(server, job.id);
  expect(cancelled.job.status).toBe("cancelled");
  expect(cancelled.lease).toBeUndefined();

  const again = await api(server, `/api/jobs/${job.id}/abort`, {
    method: "POST",
  });
  expect(again.status).toBe(409);
});

/** Read a response body to the end, without a loop. */
const readBody = async (response: Response): Promise<string> => {
  const reader = response.body?.getReader();
  return reader === undefined ? "" : readAll(reader);
};

const readAll = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<string> => {
  const next = await reader.read();
  if (next.done) {
    return "";
  }
  return (
    new TextDecoder().decode(next.value) + (await readAll(reader))
  );
};

test("forces a worker that ignores SIGTERM", async () => {
  const world = await makeWorld();
  const fake = makeSpawner(true);
  const server = await start(world, fake);
  const job = await submitJob(server, world.cwd);
  const [worker] = fake.workers;

  await api(server, `/api/jobs/${job.id}/abort`, { method: "POST" });
  expect(worker?.kills).toContain("SIGTERM");

  // The grace period expires, the group is SIGKILLed and the job settles.
  const cancelled = await waitForTerminal(server, job.id);
  expect(cancelled.job.status).toBe("cancelled");
  expect(worker?.kills).toContain("SIGKILL");
});

test("replays job events over SSE and ends the stream when terminal", async () => {
  const world = await makeWorld();
  const fake = makeSpawner();
  const server = await start(world, fake);
  const job = await submitJob(server, world.cwd);

  const response = await api(server, `/api/jobs/${job.id}/events`);
  expect(response.status).toBe(200);
  const [worker] = fake.workers;
  worker?.exit({ code: 0, signal: null });
  const text = await readBody(response);
  expect(text).toContain('"type":"job_started"');
  expect(text).toContain('"type":"job_succeeded"');
  expect(text).toContain("event: done");
});

test("recovers a lease left by a previous daemon", async () => {
  const world = await makeWorld();
  const old = await createWorkspaceStore({
    workspaceId: "ws",
    writer: "old-daemon",
    dataHome: world.dataHome,
  });
  old.jobs.create({
    id: "job-old",
    kind: "orchestrate",
    payload: {
      cwd: world.cwd,
      taskFile: "task.md",
      flags: {},
      orchestrationId: "job-old",
    },
  });
  old.jobs.acquireLease({
    jobId: "job-old",
    owner: { host: "test", session: "old-daemon" },
    ttlMs: 60_000,
  });
  old.jobs.setStatus("job-old", "running");
  await old.close();

  const server = await start(world, makeSpawner());
  const recovered = await readJob(server, "job-old");
  expect(recovered.job.status).toBe("failed");
  expect(recovered.lease).toBeUndefined();
});
