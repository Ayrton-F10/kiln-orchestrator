/**
 * Aborting a job: signal the active worker group, or settle a job no worker is
 * running. An abort is final; the supervisor never retries it.
 */

import { isTerminalJobStatus } from "./job-types.js";
import type { StoredJob } from "./job-types.js";
import { appendEvent } from "./job-service-context.js";
import type { ActiveJob, ServiceContext } from "./job-service-context.js";
import { settle } from "./job-service-settle.js";
import type { JobResult } from "./job-service-types.js";

const failure = (status: number, error: string): JobResult => ({
  ok: false,
  status,
  error,
});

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
  const pending = context.retries.get(job.id);
  if (pending !== undefined) {
    clearTimeout(pending);
    context.retries.delete(job.id);
  }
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

export const abort = (context: ServiceContext, id: string): JobResult => {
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
