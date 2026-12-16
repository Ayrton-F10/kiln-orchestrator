import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { z } from "zod";
import { serverDiscoveryPath } from "@f10-io/kiln-orchestrator";
import { createWorkspaceStore } from "@f10-io/kiln-orchestrator/kiln/server/store";
import { startServer } from "@f10-io/kiln-orchestrator/kiln/server/bootstrap";
import type { KilnServer } from "@f10-io/kiln-orchestrator/kiln/server/bootstrap";

// Each server boots the dashboard plugins and a real listener.
vi.setConfig({ testTimeout: 30_000 });

const roots: string[] = [];
const servers: KilnServer[] = [];
const orphans: number[] = [];

afterEach(async () => {
  for (const pid of orphans.splice(0)) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // The worker is already gone.
      }
    }
  }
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

/** The pid a spawned worker must have, or a helpful failure. */
const requirePid = (pid: number | undefined): number => {
  if (pid === undefined) {
    throw new Error("the spawned worker has no pid");
  }
  return pid;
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
  options: {
    readonly maxAttempts?: number;
    readonly jobTimeoutMs?: number;
    readonly retryBaseMs?: number;
    readonly retryMaxMs?: number;
    readonly reaperIntervalMs?: number;
    readonly killGraceMs?: number;
    readonly leaseTtlMs?: number;
    readonly heartbeatMs?: number;
    readonly jobEventKeepAliveMs?: number;
  } = {},
): Promise<KilnServer> => {
  const server = await startServer({
    cwd: world.cwd,
    dataHome: world.dataHome,
    workspaceId: "ws",
    vcs: "git",
    jobSpawner: fake.spawner,
    ...options,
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
  body?: Record<string, unknown>,
): Promise<Response> =>
  api(server, "/api/jobs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(
      body ?? { cwd, taskFile: "task.md", flags: { agents: 1 } },
    ),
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

test("rejects a job for another workspace without leaving a job behind", async () => {
  const world = await makeWorld();
  const server = await start(world, makeSpawner());
  const response = await submit(server, join(world.cwd, "elsewhere"));
  expect(response.status).toBe(400);

  const list = await api(server, "/api/jobs");
  const jobs = z
    .object({ jobs: z.array(z.object({ id: z.string() })) })
    .parse(await list.json());
  expect(jobs.jobs).toStrictEqual([]);
});

test("reuses the job a repeated idempotency key already created", async () => {
  const world = await makeWorld();
  const server = await start(world, makeSpawner());
  const body = {
    cwd: world.cwd,
    taskFile: "task.md",
    flags: { agents: 1 },
    idempotencyKey: "same-request",
  };

  const firstResponse = await submit(server, world.cwd, body);
  const first = submitted.parse(await firstResponse.json());
  const secondResponse = await submit(server, world.cwd, body);
  const second = submitted.parse(await secondResponse.json());

  expect(second.id).toBe(first.id);
  expect(second.status).toBe("running");
});

test("does not crash on a malformed percent-encoded job id", async () => {
  const world = await makeWorld();
  const server = await start(world, makeSpawner());

  const malformed = await fetch(new URL("/api/jobs/%/events", server.url));
  expect(malformed.status).toBe(404);

  // The daemon must still answer after the rejected path.
  const health = await fetch(new URL("/api/health", server.url));
  expect(health.status).toBe(200);
});

test("reports the workspace the server owns in its health", async () => {
  const world = await makeWorld();
  const server = await start(world, makeSpawner());

  const healthResponse = await fetch(new URL("/api/health", server.url));
  const health = z
    .object({ workspace: z.string() })
    .parse(await healthResponse.json());
  expect(health.workspace).toBe(world.cwd);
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

test("dead-letters a failed job, then retries it as a second attempt", async () => {
  const world = await makeWorld();
  const fake = makeSpawner();
  const server = await start(world, fake, { maxAttempts: 1 });
  const job = await submitJob(server, world.cwd);

  const [firstWorker] = fake.workers;
  firstWorker?.exit({ code: 1, signal: null });
  const failed = await waitForTerminal(server, job.id);
  expect(failed.job.status).toBe("dead_letter");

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
  return new TextDecoder().decode(next.value) + (await readAll(reader));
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

test("retries a transient worker failure automatically, then succeeds", async () => {
  const world = await makeWorld();
  const fake = makeSpawner();
  const server = await start(world, fake, {
    retryBaseMs: 1,
    retryMaxMs: 5,
  });
  const job = await submitJob(server, world.cwd);

  fake.workers[0]?.exit({ code: 1, signal: null });
  await vi.waitFor(
    () => {
      expect(fake.workers).toHaveLength(2);
    },
    { timeout: 10_000, interval: 10 },
  );
  fake.workers[1]?.exit({ code: 0, signal: null });

  const settled = await waitForTerminal(server, job.id);
  expect(settled.job.status).toBe("succeeded");
  expect(settled.attempts.map((attempt) => attempt.status)).toStrictEqual([
    "failed",
    "succeeded",
  ]);

  const events = await readBody(
    await api(server, `/api/jobs/${job.id}/events`),
  );
  expect(events).toContain('"type":"job_retry_scheduled"');
  expect(events).toContain('"type":"job_succeeded"');
});

test("dead-letters a job once its attempt budget is spent", async () => {
  const world = await makeWorld();
  const fake = makeSpawner();
  const server = await start(world, fake, {
    retryBaseMs: 1,
    retryMaxMs: 5,
    maxAttempts: 2,
  });
  const job = await submitJob(server, world.cwd);

  fake.workers[0]?.exit({ code: 1, signal: null });
  await vi.waitFor(
    () => {
      expect(fake.workers).toHaveLength(2);
    },
    { timeout: 10_000, interval: 10 },
  );
  fake.workers[1]?.exit({ code: 1, signal: null });

  const settled = await waitForTerminal(server, job.id);
  expect(settled.job.status).toBe("dead_letter");
  expect(settled.attempts.map((attempt) => attempt.status)).toStrictEqual([
    "failed",
    "failed",
  ]);

  const response = await api(server, `/api/jobs/${job.id}`);
  const incidentDetail = z
    .object({ incidents: z.array(z.object({ kind: z.string() })) })
    .parse(await response.json());
  expect(incidentDetail.incidents.map((incident) => incident.kind)).toContain(
    "dead_letter",
  );
});

test("kills a worker at its wall-clock bound and dead-letters the job", async () => {
  const world = await makeWorld();
  const fake = makeSpawner(true);
  const server = await start(world, fake, {
    jobTimeoutMs: 50,
    killGraceMs: 20,
    maxAttempts: 1,
  });
  const job = await submitJob(server, world.cwd);

  const settled = await waitForTerminal(server, job.id);
  expect(settled.job.status).toBe("dead_letter");
  expect(fake.workers[0]?.kills).toContain("SIGTERM");
  expect(fake.workers[0]?.kills).toContain("SIGKILL");

  const events = await readBody(
    await api(server, `/api/jobs/${job.id}/events`),
  );
  expect(events).toContain('"type":"job_timeout"');
  expect(events).toContain("wall-clock bound");
  expect(events).toContain('"type":"job_dead_lettered"');
});

test("the reaper dead-letters a lease that expires while the daemon runs", async () => {
  const world = await makeWorld();
  const fake = makeSpawner();
  const server = await start(world, fake, {
    leaseTtlMs: 20,
    heartbeatMs: 10_000,
    reaperIntervalMs: 10,
    maxAttempts: 1,
  });
  const job = await submitJob(server, world.cwd);

  const settled = await waitForTerminal(server, job.id);
  expect(settled.job.status).toBe("dead_letter");
  expect(settled.lease).toBeUndefined();

  const response = await api(server, `/api/jobs/${job.id}`);
  const incidentDetail = z
    .object({ incidents: z.array(z.object({ kind: z.string() })) })
    .parse(await response.json());
  expect(incidentDetail.incidents.map((incident) => incident.kind)).toContain(
    "interrupted",
  );
});

test("health and metrics report job counts, workers and the lease", async () => {
  const world = await makeWorld();
  const fake = makeSpawner();
  const server = await start(world, fake);
  const job = await submitJob(server, world.cwd);

  const healthResponse = await fetch(new URL("/api/health", server.url));
  const health = z
    .object({
      jobs: z.object({
        total: z.number(),
        activeWorkers: z.number(),
        byStatus: z.record(z.string(), z.number()),
        lease: z.object({ jobId: z.string() }).optional(),
      }),
    })
    .parse(await healthResponse.json());
  expect(health.jobs.total).toBe(1);
  expect(health.jobs.activeWorkers).toBe(1);
  expect(health.jobs.byStatus["running"]).toBe(1);
  expect(health.jobs.lease?.jobId).toBe(job.id);

  const metricsResponse = await api(server, "/api/metrics");
  const metrics = z
    .object({ total: z.number(), activeWorkers: z.number() })
    .parse(await metricsResponse.json());
  expect(metrics.total).toBe(1);
  expect(metrics.activeWorkers).toBe(1);
});

test("serves a job to the dashboard by orchestration id, and refuses foreign origins", async () => {
  const world = await makeWorld();
  const fake = makeSpawner();
  const server = await start(world, fake);
  const job = await submitJob(server, world.cwd);

  const response = await fetch(
    new URL(
      `/api/jobs/by-orchestration/${encodeURIComponent(job.id)}`,
      server.url,
    ),
  );
  const jobDetail = z
    .object({
      job: z.object({ id: z.string(), status: z.string() }),
      attempts: z.array(z.object({ status: z.string() })),
    })
    .parse(await response.json());
  expect(jobDetail.job.id).toBe(job.id);
  expect(jobDetail.attempts.map((attempt) => attempt.status)).toStrictEqual([
    "running",
  ]);

  const missing = await fetch(
    new URL("/api/jobs/by-orchestration/missing", server.url),
  );
  expect(missing.status).toBe(404);

  const foreign = await fetch(
    new URL(
      `/api/jobs/by-orchestration/${encodeURIComponent(job.id)}`,
      server.url,
    ),
    { headers: { origin: "http://evil.example" } },
  );
  expect(foreign.status).toBe(403);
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

test("keeps an idle job event stream alive", async () => {
  const world = await makeWorld();
  const fake = makeSpawner();
  const server = await start(world, fake, { jobEventKeepAliveMs: 50 });
  const job = await submitJob(server, world.cwd);

  const response = await api(server, `/api/jobs/${job.id}/events`);
  expect(response.status).toBe(200);
  // The job stays running, so the stream has nothing to send after the
  // replay. Give the tail time to write an idle comment, then finish the job
  // so the response body ends and can be read whole.
  await new Promise((resolve) => {
    setTimeout(resolve, 1000);
  });
  fake.workers[0]?.exit({ code: 0, signal: null });
  const text = await response.text();
  expect(text).toContain('"type":"job_started"');
  expect(text).toContain(": keep-alive");
  expect(text).toContain("event: done");
});

test("replays a job timeline only after the given cursor", async () => {
  const world = await makeWorld();
  const fake = makeSpawner();
  const server = await start(world, fake);
  const job = await submitJob(server, world.cwd);
  fake.workers[0]?.exit({ code: 0, signal: null });
  await waitForTerminal(server, job.id);

  const all = await readBody(await api(server, `/api/jobs/${job.id}/events`));
  const started =
    /"id":(?<id>\d+),"workspaceId"[^}]*"type":"job_started"/u.exec(all);
  const cursor = started?.groups?.["id"];
  expect(cursor).toBeDefined();

  const tailResponse = await api(
    server,
    `/api/jobs/${job.id}/events?after=${String(cursor)}`,
  );
  const tail = await readBody(tailResponse);
  expect(tail).not.toContain('"type":"job_started"');
  expect(tail).toContain('"type":"job_succeeded"');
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
  expect(recovered.job.status).toBe("dead_letter");
  expect(recovered.lease).toBeUndefined();

  const recoveredResponse = await api(server, "/api/jobs/job-old");
  const recoveredDetail = z
    .object({ incidents: z.array(z.object({ kind: z.string() })) })
    .parse(await recoveredResponse.json());
  expect(
    recoveredDetail.incidents.map((incident) => incident.kind),
  ).toStrictEqual(["interrupted"]);

  const events = await readBody(await api(server, "/api/jobs/job-old/events"));
  expect(events).toContain('"type":"job_dead_lettered"');
  expect(events).toContain(
    "The Kiln server restarted while this job was running.",
  );
});

test("stops the worker a previous daemon left running", async () => {
  const world = await makeWorld();
  // A detached worker from a daemon that died: its command line is what marks
  // it as ours, so it must carry the job entry point and the job id.
  const child = spawn(
    process.execPath,
    ["-e", "setInterval(() => {}, 1000)", "jobs", "work", "job-orphan"],
    { detached: true, stdio: "ignore" },
  );
  const pid = requirePid(child.pid);
  orphans.push(pid);
  const exited = once(child, "exit").then(() => true);

  const old = await createWorkspaceStore({
    workspaceId: "ws",
    writer: "old-daemon",
    dataHome: world.dataHome,
  });
  old.jobs.create({
    id: "job-orphan",
    kind: "orchestrate",
    payload: {
      cwd: world.cwd,
      taskFile: "task.md",
      flags: {},
      orchestrationId: "job-orphan",
    },
  });
  old.jobs.acquireLease({
    jobId: "job-orphan",
    owner: {
      host: hostname(),
      session: "old-daemon",
      pid,
      pgid: pid,
    },
    ttlMs: 60_000,
  });
  old.jobs.setStatus("job-orphan", "running");
  await old.close();

  await start(world, makeSpawner());
  const stopped = await Promise.race([
    exited,
    new Promise<false>((resolve) => {
      setTimeout(() => {
        resolve(false);
      }, 5000);
    }),
  ]);
  expect(stopped).toBe(true);
});
