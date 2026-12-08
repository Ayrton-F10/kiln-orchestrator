/**
 * The job service: the daemon's owner of orchestration jobs.
 *
 * A CLI submits a job; the service records it, takes the workspace's lease and
 * starts one worker process group. The worker runs the existing orchestration
 * and publishes to this daemon's dashboard. The service heartbeats the lease,
 * settles the job when the worker exits, and kills the group on abort, so
 * closing the CLI never stops the run and a workspace runs one orchestration.
 */

import { hostname } from "node:os";
import { isTerminalJobStatus } from "./job-types.js";
import type { JobPayload, JobStatus, StoredJob } from "./job-types.js";
import { appendEvent, leaseOwner, liveLease } from "./job-service-context.js";
import type { ActiveJob, ServiceContext } from "./job-service-context.js";
import {
  closeJobs,
  recoverJobs,
} from "./job-service-recovery.js";
import { settle, settleExit, startHeartbeat } from "./job-service-settle.js";
import type {
  JobDetail,
  JobResult,
  JobService,
  JobServiceOptions,
  SubmitJobInput,
} from "./job-service-types.js";
import { newJobId } from "./store-jobs.js";

const failure = (status: number, error: string): JobResult => ({
  ok: false,
  status,
  error,
});

const busy = (workspace: string): JobResult =>
  failure(409, `An orchestration is already running in ${workspace}.`);

const track = (
  context: ServiceContext,
  active: Omit<ActiveJob, "cancelled" | "leaseLost" | "settled" | "heartbeat" | "killTimer">,
): void => {
  const tracked: ActiveJob = {
    ...active,
    cancelled: false,
    leaseLost: false,
    settled: false,
    heartbeat: undefined,
    killTimer: undefined,
  };
  context.active.set(tracked.job.id, tracked);
  startHeartbeat(context, tracked);
  const observed = tracked.worker.handle.exited
    .then((exit) => {
      settleExit(context, tracked, exit);
      return undefined;
    })
    .catch(() => {
      settleExit(context, tracked, { code: null, signal: null });
      return undefined;
    });
  void observed;
};

/** Start the attempt and its worker, then track them. The lease is held. */
const startWorker = (
  context: ServiceContext,
  job: StoredJob,
  leaseToken: string,
): JobResult => {
  context.store.jobs.setStatus(job.id, "running");
  const attempt = context.store.jobs.startAttempt({ jobId: job.id });
  appendEvent(context.store, {
    jobId: job.id,
    type: "job_started",
    data: { attempt: attempt.attempt },
  });
  let worker;
  try {
    worker = context.spawner.spawn(job);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    settle(context.store, {
      jobId: job.id,
      attemptId: attempt.id,
      status: "failed",
      attemptStatus: "failed",
      eventType: "job_failed",
      leaseToken,
      error: `The worker could not start: ${message}`,
    });
    return { ok: true, job: context.store.jobs.read(job.id) ?? job };
  }
  const lease = context.store.jobs.readLease();
  if (lease !== undefined) {
    context.store.jobs.setLeaseOwner({
      token: lease.token,
      owner: leaseOwner(context, worker.handle.pid),
    });
    track(context, { job, lease, attempt, worker });
  }
  return { ok: true, job: context.store.jobs.read(job.id) ?? job };
};

/** Check the workspace, take its lease and start the worker. */
const launch = (context: ServiceContext, job: StoredJob): JobResult => {
  if (job.payload.cwd !== context.workspace) {
    return failure(
      400,
      `Jobs run in the server's workspace ${context.workspace}, not ${job.payload.cwd}.`,
    );
  }
  if (liveLease(context.store) !== undefined) {
    return busy(context.workspace);
  }
  const lease = context.store.jobs.acquireLease({
    jobId: job.id,
    owner: leaseOwner(context),
    ttlMs: context.leaseTtlMs,
  });
  if (lease === undefined) {
    return busy(context.workspace);
  }
  return startWorker(context, job, lease.token);
};

const submit = (context: ServiceContext, input: SubmitJobInput): JobResult => {
  // Refuse before writing a row: a rejected submission must not leave a job
  // behind that never ran.
  if (liveLease(context.store) !== undefined) {
    return busy(context.workspace);
  }
  const id = newJobId();
  const payload: JobPayload = { ...input.payload, orchestrationId: id };
  const { job, reused } = context.store.jobs.create({
    id,
    kind: "orchestrate",
    payload,
    ...(input.idempotencyKey === undefined
      ? {}
      : { idempotencyKey: input.idempotencyKey }),
  });
  return reused ? { ok: true, job } : launch(context, job);
};

/** Signal an active job's group, and force it after the grace period. */
const abortActive = (context: ServiceContext, active: ActiveJob): void => {
  if (active.cancelled) {
    return;
  }
  active.cancelled = true;
  appendEvent(context.store, {
    jobId: active.job.id,
    type: "job_abort_requested",
  });
  active.worker.handle.kill("SIGTERM");
  active.killTimer = setTimeout(() => {
    active.worker.handle.kill("SIGKILL");
  }, context.killGraceMs);
};

/** Cancel a job no worker is running, such as one left by a restart. */
const abortOrphan = (context: ServiceContext, job: StoredJob): JobResult => {
  const lease = context.store.jobs.readLease();
  settle(context.store, {
    jobId: job.id,
    attemptId: undefined,
    status: "cancelled",
    attemptStatus: "cancelled",
    eventType: "job_cancelled",
    leaseToken: lease?.jobId === job.id ? lease.token : "",
    error: "Aborted while no worker was running.",
  });
  return { ok: true, job: context.store.jobs.read(job.id) ?? job };
};

const abort = (context: ServiceContext, id: string): JobResult => {
  const job = context.store.jobs.read(id);
  if (job === undefined) {
    return failure(404, "Job not found.");
  }
  const active = context.active.get(id);
  if (active !== undefined) {
    abortActive(context, active);
    return { ok: true, job: context.store.jobs.read(id) ?? job };
  }
  return isTerminalJobStatus(job.status)
    ? failure(409, "This job is no longer active.")
    : abortOrphan(context, job);
};

const RETRYABLE: readonly JobStatus[] = ["failed", "dead_letter", "cancelled"];

const retry = (context: ServiceContext, id: string): JobResult => {
  const job = context.store.jobs.read(id);
  if (job === undefined) {
    return failure(404, "Job not found.");
  }
  if (!RETRYABLE.some((status) => status === job.status)) {
    return failure(409, "Only a finished job can be retried.");
  }
  if (liveLease(context.store) !== undefined) {
    return busy(context.workspace);
  }
  return launch(context, job);
};

const rerun = (context: ServiceContext, id: string): JobResult => {
  const job = context.store.jobs.read(id);
  if (job === undefined) {
    return failure(404, "Job not found.");
  }
  if (!isTerminalJobStatus(job.status)) {
    return failure(409, "Only a finished job can be rerun.");
  }
  const { orchestrationId: _previous, ...rest } = job.payload;
  return submit(context, {
    payload: { ...rest, ofJob: job.id },
  });
};

const get = (context: ServiceContext, id: string): JobDetail | undefined => {
  const job = context.store.jobs.read(id);
  if (job === undefined) {
    return undefined;
  }
  const lease = context.store.jobs.readLease();
  return {
    job,
    lease: lease?.jobId === id ? lease : undefined,
    attempts: context.store.jobs.listAttempts(id),
    incidents: context.store.jobs.listIncidents(id),
  };
};

/** Build the job service over one workspace store. */
export const createJobService = (options: JobServiceOptions): JobService => {
  const context: ServiceContext = {
    store: options.store,
    workspace: options.workspace,
    spawner: options.spawner,
    writer: options.writer,
    host: hostname(),
    leaseTtlMs: options.leaseTtlMs ?? 60_000,
    heartbeatMs: options.heartbeatMs ?? 20_000,
    killGraceMs: options.killGraceMs ?? 5000,
    active: new Map(),
  };
  return {
    submit: (input) => submit(context, input),
    list: (limit) => context.store.jobs.list(limit ?? 50),
    get: (id) => get(context, id),
    events: (id, afterId) =>
      context.store.jobs.readEvents({ jobId: id, afterId }),
    abort: (id) => abort(context, id),
    rerun: (id) => rerun(context, id),
    retry: (id) => retry(context, id),
    recover: () => recoverJobs(context),
    close: () => closeJobs(context),
  };
};
