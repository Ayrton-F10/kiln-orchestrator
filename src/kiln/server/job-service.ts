/**
 * The job service: the daemon's owner of orchestration jobs.
 *
 * A CLI submits a job; the service records it, takes the workspace's lease and
 * starts one worker process group. The worker runs the existing orchestration
 * and publishes to this daemon's dashboard. The service heartbeats the lease,
 * settles the job when the worker exits, and kills the group on abort, so
 * closing the CLI never stops the run and a workspace runs one orchestration.
 */

import { isTerminalJobStatus } from "./job-types.js";
import type {
  JobPayload,
  JobStatus,
  LeaseRecord,
  StoredJob,
} from "./job-types.js";
import {
  appendEvent,
  createServiceContext,
  leaseOwner,
  liveLease,
} from "./job-service-context.js";
import type { ActiveJob, ServiceContext } from "./job-service-context.js";
import { abort } from "./job-service-abort.js";
import { jobMetrics } from "./job-service-metrics.js";
import { closeJobs, reapJobs, recoverJobs } from "./job-service-recovery.js";
import { interruptLease, settle, settleExit } from "./job-service-settle.js";
import {
  scheduleRetry,
  startHeartbeat,
  startTimeout,
} from "./job-service-timers.js";
import type {
  JobDetail,
  JobResult,
  JobService,
  JobServiceOptions,
  SubmitJobInput,
} from "./job-service-types.js";
import { nowIso } from "./store-db.js";
import { newJobId } from "./store-jobs.js";

const failure = (status: number, error: string): JobResult => ({
  ok: false,
  status,
  error,
});

const busy = (workspace: string): JobResult =>
  failure(409, `An orchestration is already running in ${workspace}.`);

const wrongWorkspace = (context: ServiceContext, cwd: string): JobResult =>
  failure(
    400,
    `Jobs run in the server's workspace ${context.workspace}, not ${cwd}.`,
  );

const track = (
  context: ServiceContext,
  active: Omit<
    ActiveJob,
    | "cancelled"
    | "timedOut"
    | "leaseLost"
    | "settled"
    | "heartbeat"
    | "killTimer"
    | "timeoutTimer"
  >,
): void => {
  const tracked: ActiveJob = {
    ...active,
    cancelled: false,
    timedOut: false,
    leaseLost: false,
    settled: false,
    heartbeat: undefined,
    killTimer: undefined,
    timeoutTimer: undefined,
  };
  context.active.set(tracked.job.id, tracked);
  startHeartbeat(context, tracked);
  startTimeout(context, tracked);
  const observed = tracked.worker.handle.exited
    .then((exit) => {
      const retry = settleExit(context, tracked, exit);
      if (retry !== undefined) {
        scheduleRetry({
          context,
          job: tracked.job,
          plan: retry,
          launch,
        });
      }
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
  lease: LeaseRecord,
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
      leaseToken: lease.token,
      error: `The worker could not start: ${message}`,
    });
    return { ok: true, job: context.store.jobs.read(job.id) ?? job };
  }
  context.store.jobs.setLeaseOwner({
    token: lease.token,
    owner: leaseOwner(context, worker.handle.pid),
  });
  track(context, {
    job,
    lease,
    attempt,
    worker,
    timeoutMs: context.jobTimeoutMs,
  });
  return { ok: true, job: context.store.jobs.read(job.id) ?? job };
};

/** Check the workspace, take its lease and start the worker. */
const launch = (context: ServiceContext, job: StoredJob): JobResult => {
  if (job.payload.cwd !== context.workspace) {
    return wrongWorkspace(context, job.payload.cwd);
  }
  const existing = context.store.jobs.readLease();
  if (existing !== undefined) {
    if (existing.expiresAt > nowIso()) {
      return busy(context.workspace);
    }
    // An expired lease is debris from a stopped daemon or a stalled worker.
    // Its worker may still be alive; stop it before this job takes over, so
    // two orchestrations never share the workspace.
    interruptLease({
      store: context.store,
      lease: existing,
      reason: "The previous orchestration's workspace lease expired.",
    });
  }
  const lease = context.store.jobs.acquireLease({
    jobId: job.id,
    owner: leaseOwner(context),
    ttlMs: context.leaseTtlMs,
  });
  if (lease === undefined) {
    return busy(context.workspace);
  }
  context.store.jobs.setStatus(job.id, "leased");
  return startWorker(context, job, lease);
};

const submit = (context: ServiceContext, input: SubmitJobInput): JobResult => {
  if (input.payload.cwd !== context.workspace) {
    return wrongWorkspace(context, input.payload.cwd);
  }
  const id = newJobId();
  const payload: JobPayload = { ...input.payload, orchestrationId: id };
  const { job, reused } = context.store.jobs.create({
    id,
    kind: "orchestrate",
    payload,
    maxAttempts: context.maxAttempts,
    ...(input.idempotencyKey === undefined
      ? {}
      : { idempotencyKey: input.idempotencyKey }),
  });
  if (reused) {
    // A repeated request gets the job it already created, even while that job
    // still holds the workspace.
    return { ok: true, job };
  }
  if (liveLease(context.store) !== undefined) {
    // Refuse before the row matters: a rejected submission must not leave a
    // job behind that never ran.
    context.store.jobs.remove(job.id);
    return busy(context.workspace);
  }
  const launched = launch(context, job);
  if (!launched.ok) {
    // The lease was taken between the check above and `launch`; the job never
    // started, so remove it rather than leave a queued row that cannot settle.
    context.store.jobs.remove(job.id);
  }
  return launched;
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
  // A person asked for another try. Extend the budget so this attempt is not
  // dead-lettered the moment it fails for exceeding the automatic limit.
  const used = context.store.jobs.listAttempts(id).length;
  context.store.jobs.setMaxAttempts(id, Math.max(job.maxAttempts, used + 1));
  return launch(context, context.store.jobs.read(id) ?? job);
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
  const context = createServiceContext(options);
  // A lease can expire while this daemon still runs (a missed heartbeat, a
  // second process). Sweep it periodically, not only at start.
  if (context.reaperIntervalMs > 0) {
    context.reaper = setInterval(() => {
      reapJobs(context);
    }, context.reaperIntervalMs);
    context.reaper.unref?.();
  }
  const close = (): Promise<void> => {
    if (context.reaper !== undefined) {
      clearInterval(context.reaper);
      context.reaper = undefined;
    }
    for (const timer of context.retries.values()) {
      clearTimeout(timer);
    }
    context.retries.clear();
    return closeJobs(context);
  };
  return {
    submit: (input) => submit(context, input),
    list: (limit) => context.store.jobs.list(limit ?? 50),
    get: (id) => get(context, id),
    events: (id, afterId) =>
      context.store.jobs.readEvents({ jobId: id, afterId }),
    metrics: () => jobMetrics(context),
    abort: (id) => abort(context, id),
    rerun: (id) => rerun(context, id),
    retry: (id) => retry(context, id),
    recover: () => recoverJobs(context),
    close,
  };
};
