/**
 * The job service's timers: the lease heartbeat that proves a worker is alive,
 * and the wall-clock bound that stops a wedged one.
 */

import { appendEvent, liveLease } from "./job-service-context.js";
import type { ActiveJob, ServiceContext } from "./job-service-context.js";
import type { RetryPlan } from "./job-service-settle.js";
import type { JobResult } from "./job-service-types.js";
import type { StoredJob } from "./job-types.js";

/** Refresh the lease while the worker lives; stop it when the lease is gone. */
export const startHeartbeat = (
  context: ServiceContext,
  active: ActiveJob,
): void => {
  active.heartbeat = setInterval(() => {
    const kept = context.store.jobs.heartbeat({
      token: active.lease.token,
      ttlMs: context.leaseTtlMs,
    });
    if (kept) {
      return;
    }
    // Another daemon or the reaper took the workspace. Stop the worker
    // rather than let two orchestrations share it.
    active.leaseLost = true;
    active.worker.handle.kill("SIGKILL");
  }, context.heartbeatMs);
};

/**
 * Bound a job's wall-clock time. A wedged phase never reports progress, so the
 * supervisor signals the whole group at the bound and lets the exit settle the
 * job (which retries or dead-letters it). SIGTERM lets the orchestration unwind
 * its sandboxes; SIGKILL follows after the grace period.
 */
export const startTimeout = (
  context: ServiceContext,
  active: ActiveJob,
): void => {
  if (context.jobTimeoutMs <= 0) {
    return;
  }
  active.timeoutTimer = setTimeout(() => {
    if (active.settled || active.cancelled) {
      return;
    }
    active.timedOut = true;
    appendEvent(context.store, {
      jobId: active.job.id,
      type: "job_timeout",
      data: { timeoutMs: context.jobTimeoutMs },
    });
    active.worker.handle.kill("SIGTERM");
    active.killTimer = setTimeout(() => {
      active.worker.handle.kill("SIGKILL");
    }, context.killGraceMs);
  }, context.jobTimeoutMs);
  active.timeoutTimer.unref?.();
};

/** How the retry timer re-launches a job; the service owns the real one. */
export type LaunchJob = (context: ServiceContext, job: StoredJob) => JobResult;

/**
 * Run a job again after its backoff elapses. The job may have been aborted or
 * rerun while it waited, and another submission may hold the workspace, so
 * re-read both before launching.
 */
export const scheduleRetry = (input: {
  readonly context: ServiceContext;
  readonly job: StoredJob;
  readonly plan: RetryPlan;
  readonly launch: LaunchJob;
}): void => {
  const { context, job, plan, launch } = input;
  const timer = setTimeout(() => {
    context.retries.delete(job.id);
    const current = context.store.jobs.read(job.id);
    if (current === undefined || current.status !== "retry_wait") {
      return;
    }
    if (liveLease(context.store) !== undefined) {
      // The workspace went to another job; the reaper settles this one.
      return;
    }
    launch(context, current);
  }, plan.delayMs);
  timer.unref?.();
  context.retries.set(job.id, timer);
};
