import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { createWorkspaceStore } from "@f10-io/kiln-orchestrator/kiln/server/store";
import type { WorkspaceStore } from "@f10-io/kiln-orchestrator/kiln/server/store";

const roots: string[] = [];
const stores: WorkspaceStore[] = [];

afterEach(async () => {
  await Promise.allSettled(
    stores.splice(0).map(async (store) => store.close()),
  );
  await Promise.all(
    roots
      .splice(0)
      .map(async (root) => rm(root, { recursive: true, force: true })),
  );
});

const makeHome = async (): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), "kiln-jobs-"));
  roots.push(root);
  return join(root, "data");
};

const open = async (
  dataHome: string,
  writer = "writer",
): Promise<WorkspaceStore> => {
  const store = await createWorkspaceStore({
    workspaceId: "ws",
    writer,
    dataHome,
  });
  stores.push(store);
  return store;
};

const payload = {
  cwd: "/repo",
  taskFile: "task.md",
  flags: { agents: 1 },
  orchestrationId: "job-1",
};

const owner = { host: "test-host", session: "session-1" };

test("creates a job in queued and reads it back from a new handle", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome);
  const { job, reused } = store.jobs.create({
    id: "job-1",
    kind: "orchestrate",
    payload,
  });

  expect(reused).toBe(false);
  expect(job.status).toBe("queued");
  expect(job.payload).toStrictEqual(payload);
  expect(store.jobs.list(10).map((entry) => entry.id)).toStrictEqual(["job-1"]);

  await store.close();
  const reopened = await open(dataHome, "other");
  expect(reopened.jobs.read("job-1")?.payload.taskFile).toBe("task.md");
  expect(reopened.jobs.setStatus("job-1", "running")?.status).toBe("running");
  expect(reopened.jobs.setStatus("missing", "running")).toBeUndefined();
});

test("reuses a job with the same idempotency key", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome);
  const first = store.jobs.create({
    id: "job-1",
    kind: "orchestrate",
    payload,
    idempotencyKey: "key-1",
  });
  const second = store.jobs.create({
    id: "job-2",
    kind: "orchestrate",
    payload,
    idempotencyKey: "key-1",
  });

  expect(first.reused).toBe(false);
  expect(second.reused).toBe(true);
  expect(second.job.id).toBe("job-1");
  expect(store.jobs.list(10)).toHaveLength(1);
});

/** The live lease's token, or "" when there is none. */
const leaseToken = (store: WorkspaceStore): string =>
  store.jobs.readLease()?.token ?? "";

/** The live lease's expiry, or "" when there is none. */
const leaseExpiry = (store: WorkspaceStore): string =>
  store.jobs.readLease()?.expiresAt ?? "";

test("one live lease per workspace", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome);
  store.jobs.create({ id: "job-1", kind: "orchestrate", payload });
  store.jobs.create({
    id: "job-2",
    kind: "orchestrate",
    payload: { ...payload, orchestrationId: "job-2" },
  });

  const lease = store.jobs.acquireLease({
    jobId: "job-1",
    owner,
    ttlMs: 60_000,
  });
  expect(lease?.jobId).toBe("job-1");
  // A second job cannot take the workspace while the first lease is live.
  expect(
    store.jobs.acquireLease({ jobId: "job-2", owner, ttlMs: 60_000 }),
  ).toBeUndefined();
  expect(leaseToken(store)).toBe(lease?.token);
});

test("a heartbeat extends the lease", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome);
  store.jobs.create({ id: "job-1", kind: "orchestrate", payload });

  store.jobs.acquireLease({ jobId: "job-1", owner, ttlMs: 60_000 });
  const before = leaseExpiry(store);
  expect(
    store.jobs.heartbeat({ token: leaseToken(store), ttlMs: 120_000 }),
  ).toBe(true);
  expect(Date.parse(leaseExpiry(store))).toBeGreaterThan(Date.parse(before));
  expect(store.jobs.heartbeat({ token: "unknown", ttlMs: 1000 })).toBe(false);
});

test("the worker is recorded on the lease and the lease can be released", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome);
  store.jobs.create({ id: "job-1", kind: "orchestrate", payload });
  store.jobs.create({
    id: "job-2",
    kind: "orchestrate",
    payload: { ...payload, orchestrationId: "job-2" },
  });

  store.jobs.acquireLease({ jobId: "job-1", owner, ttlMs: 60_000 });
  expect(
    store.jobs.setLeaseOwner({
      token: leaseToken(store),
      owner: { ...owner, pid: 42 },
    }),
  ).toBe(true);
  expect(store.jobs.readLease()?.owner.pid).toBe(42);

  expect(store.jobs.releaseLease(leaseToken(store))).toBe(true);
  expect(store.jobs.readLease()).toBeUndefined();
  expect(
    store.jobs.acquireLease({ jobId: "job-2", owner, ttlMs: 60_000 })?.jobId,
  ).toBe("job-2");
});

test("an expired lease is taken over", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome);
  store.jobs.create({ id: "job-1", kind: "orchestrate", payload });
  const expired = store.jobs.acquireLease({
    jobId: "job-1",
    owner,
    ttlMs: -1000,
  });
  expect(expired).toBeDefined();
  expect(store.jobs.expiredLeases().map((lease) => lease.jobId)).toStrictEqual([
    "job-1",
  ]);

  const next = store.jobs.acquireLease({
    jobId: "job-1",
    owner,
    ttlMs: 60_000,
  });
  expect(next?.token).not.toBe(expired?.token);
  expect(store.jobs.expiredLeases()).toStrictEqual([]);
});

test("attempts are numbered and finish with their outcome", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome);
  store.jobs.create({ id: "job-1", kind: "orchestrate", payload });

  const first = store.jobs.startAttempt({ jobId: "job-1" });
  expect(first.attempt).toBe(1);
  expect(first.status).toBe("running");
  store.jobs.finishAttempt({
    id: first.id,
    status: "failed",
    error: "boom",
  });
  const second = store.jobs.startAttempt({
    jobId: "job-1",
    data: { resumed: true },
  });
  expect(second.attempt).toBe(2);

  const attempts = store.jobs.listAttempts("job-1");
  expect(attempts.map((attempt) => attempt.attempt)).toStrictEqual([1, 2]);
  expect(attempts[0]?.status).toBe("failed");
  expect(attempts[0]?.error).toBe("boom");
  expect(attempts[1]?.finishedAt).toBeUndefined();
  expect(attempts[1]?.data).toStrictEqual({ resumed: true });
});

test("job events are append-only and read after a cursor", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome);
  store.jobs.create({ id: "job-1", kind: "orchestrate", payload });

  const firstId = store.jobs.appendEvent({
    jobId: "job-1",
    type: "job_queued",
  });
  const secondId = store.jobs.appendEvent({
    jobId: "job-1",
    type: "job_started",
    data: { pid: 7 },
  });
  expect(secondId).toBeGreaterThan(firstId);

  const all = store.jobs.readEvents({ jobId: "job-1", afterId: 0 });
  expect(all.map((event) => event.type)).toStrictEqual([
    "job_queued",
    "job_started",
  ]);
  expect(all[1]?.data).toStrictEqual({ pid: 7 });
  const tail = store.jobs.readEvents({ jobId: "job-1", afterId: firstId });
  expect(tail.map((event) => event.type)).toStrictEqual(["job_started"]);
  expect(store.jobs.readEvents({ jobId: "job-2", afterId: 0 })).toStrictEqual(
    [],
  );
});

test("lists open jobs and removes a job that never ran", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome);
  store.jobs.create({ id: "job-1", kind: "orchestrate", payload });
  store.jobs.create({
    id: "job-2",
    kind: "orchestrate",
    payload: { ...payload, orchestrationId: "job-2" },
  });
  store.jobs.acquireLease({ jobId: "job-1", owner, ttlMs: 60_000 });
  store.jobs.setStatus("job-1", "running");
  store.jobs.setStatus("job-2", "succeeded");

  expect(store.jobs.listOpen().map((job) => job.id)).toStrictEqual(["job-1"]);

  // Removing a job drops its job-channel events with it.
  store.jobs.appendEvent({ jobId: "job-2", type: "job_succeeded" });
  expect(store.jobs.remove("job-2")).toBe(true);
  expect(store.jobs.read("job-2")).toBeUndefined();
  expect(store.jobs.readEvents({ jobId: "job-2", afterId: 0 })).toStrictEqual(
    [],
  );
  expect(store.jobs.remove("job-2")).toBe(false);
});

test("an incident is recorded once and updated in place", async () => {
  const dataHome = await makeHome();
  const store = await open(dataHome);
  store.jobs.create({ id: "job-1", kind: "orchestrate", payload });

  const created = store.jobs.recordIncident({
    id: "incident-1",
    jobId: "job-1",
    kind: "worker_exit",
    status: "open",
    detail: "the worker exited",
  });
  expect(created.status).toBe("open");

  store.jobs.recordIncident({
    id: "incident-1",
    jobId: "job-1",
    kind: "worker_exit",
    status: "resolved",
    detail: "retried",
  });
  const incidents = store.jobs.listIncidents("job-1");
  expect(incidents).toHaveLength(1);
  expect(incidents[0]?.status).toBe("resolved");
  expect(incidents[0]?.detail).toBe("retried");
});
