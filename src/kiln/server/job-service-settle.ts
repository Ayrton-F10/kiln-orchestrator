/**
 * Settling jobs: recording a final state, closing an abandoned lease, folding a
 * worker's exit into the job row, and deciding whether the supervisor retries
 * or dead-letters it.
 */

import { randomUUID } from "node:crypto";
import { isTerminalJobStatus } from "./job-types.js";
import type { AttemptStatus, JobStatus, LeaseRecord } from "./job-types.js";
import {
  appendEvent,
  clearTimers,
  closeAttempt,
  closeOpenAttempts,
} from "./job-service-context.js";
import type { ActiveJob, ServiceContext } from "./job-service-context.js";
import type { JobWorkerExit } from "./job-service-types.js";
import { reapLeaseWorker } from "./job-worker-reap.js";
import type { WorkspaceStore } from "./store-types.js";

interface SettleInput {
  readonly jobId: string;
  readonly attemptId: string | undefined;
  readonly status: JobStatus;
  readonly attemptStatus: AttemptStatus;
  readonly eventType: string;
  readonly leaseToken: string;
  readonly error?: string;
  readonly data?: Record<string, unknown>;
}

/**
 * Record a job's final state: attempt, job status, event, then lease.
 *
 * A settle that no longer owns the lease is stale: another daemon took the
 * workspace while this worker ran (or this daemon already settled it). Writing
 * the outcome then would clobber the new owner's job.
 */
export const settle = (store: WorkspaceStore, input: SettleInput): void => {
  if (
    input.leaseToken !== "" &&
    store.jobs.readLease()?.token !== input.leaseToken
  ) {
    return;
  }
  if (input.attemptId !== undefined) {
    closeAttempt(store, {
      id: input.attemptId,
      status: input.attemptStatus,
      ...(input.error === undefined ? {} : { error: input.error }),
    });
  }
  closeOpenAttempts(store, {
    jobId: input.jobId,
    status: input.attemptStatus,
    ...(input.error === undefined ? {} : { error: input.error }),
  });
  store.jobs.setStatus(input.jobId, input.status);
  appendEvent(store, {
    jobId: input.jobId,
    type: input.eventType,
    data: {
      status: input.status,
      ...(input.error === undefined ? {} : { error: input.error }),
      ...input.data,
    },
  });
  if (input.leaseToken !== "") {
    store.jobs.releaseLease(input.leaseToken);
  }
};

/** The final status a lease left by a dead daemon implies. */
export type InterruptOutcome = "failed" | "dead_letter";

/** A lease whose worker is gone, and how the job should settle. */
interface InterruptInput {
  readonly store: WorkspaceStore;
  readonly lease: LeaseRecord;
  readonly reason: string;
  /** A restart cannot know how far the run got, so it dead-letters by default. */
  readonly outcome?: InterruptOutcome;
}

/**
 * Settle a lease whose worker is gone. A lease left behind by a stopped
 * daemon keeps its job looking active forever unless it is closed here.
 */
export const interruptLease = (input: InterruptInput): void => {
  const { store, lease, reason } = input;
  const outcome = input.outcome ?? "dead_letter";
  // The worker outlives a crashed daemon; stop its group before freeing the
  // workspace it was writing to.
  reapLeaseWorker(lease);
  const job = store.jobs.read(lease.jobId);
  if (job === undefined || isTerminalJobStatus(job.status)) {
    closeOpenAttempts(store, {
      jobId: lease.jobId,
      status: "interrupted",
      error: reason,
    });
    store.jobs.releaseLease(lease.token);
    return;
  }
  store.jobs.recordIncident({
    id: randomUUID(),
    jobId: job.id,
    kind: "interrupted",
    status: "open",
    detail: reason,
    data: {
      ...(lease.owner.pid === undefined ? {} : { pid: lease.owner.pid }),
      session: lease.owner.session,
    },
  });
  settle(store, {
    jobId: job.id,
    attemptId: undefined,
    status: outcome,
    attemptStatus: "interrupted",
    eventType:
      outcome === "dead_letter" ? "job_dead_lettered" : "job_interrupted",
    leaseToken: lease.token,
    error: reason,
  });
};

interface ExitState {
  readonly status: JobStatus;
  readonly attemptStatus: AttemptStatus;
  readonly error: string | undefined;
}

/** The final state a worker exit implies, given an abort, timeout or lost lease. */
const exitState = (active: ActiveJob, exit: JobWorkerExit): ExitState => {
  if (active.cancelled) {
    return {
      status: "cancelled",
      attemptStatus: "cancelled",
      error: undefined,
    };
  }
  if (active.timedOut) {
    return {
      status: "failed",
      attemptStatus: "failed",
      error: `The job exceeded its ${String(Math.round(active.timeoutMs / 1000))}s wall-clock bound. Log: ${active.worker.logFile}`,
    };
  }
  if (active.leaseLost) {
    return {
      status: "failed",
      attemptStatus: "failed",
      error: "The workspace lease was lost while the worker ran.",
    };
  }
  if (exit.code === 0) {
    return {
      status: "succeeded",
      attemptStatus: "succeeded",
      error: undefined,
    };
  }
  return {
    status: "failed",
    attemptStatus: "failed",
    error: `The worker exited with code ${String(exit.code ?? exit.signal)}. Log: ${active.worker.logFile}`,
  };
};

/** A retry the supervisor should schedule after a transient failure. */
export interface RetryPlan {
  /** Delay before the next attempt. */
  readonly delayMs: number;
  /** The attempt that just failed, for the timeline. */
  readonly attempt: number;
  /** The attempt the retry will be. */
  readonly nextAttempt: number;
}

/**
 * Deterministic jitter: a small offset derived from the job id and attempt,
 * so several jobs do not retry at the same instant without a random source.
 */
const jitter = (jobId: string, attempt: number, baseMs: number): number => {
  if (baseMs <= 1) {
    return 0;
  }
  let hash = 0;
  for (const char of `${jobId}:${String(attempt)}`) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % Number.MAX_SAFE_INTEGER;
  }
  return hash % baseMs;
};

/** Exponential backoff with jitter, bounded by `retryMaxMs`. */
const retryDelay = (
  context: ServiceContext,
  jobId: string,
  attempt: number,
): number => {
  const exponential = context.retryBaseMs * 2 ** Math.max(0, attempt - 1);
  const bounded = Math.min(context.retryMaxMs, exponential);
  return Math.min(
    context.retryMaxMs,
    bounded + jitter(jobId, attempt, context.retryBaseMs),
  );
};

/**
 * Whether a failed attempt may be retried. The supervisor is deterministic:
 * only a transient worker failure (exit, timeout) is retried; an abort and a
 * lost lease are not, and an exhausted budget dead-letters the job.
 */
const retryPlan = (
  context: ServiceContext,
  active: ActiveJob,
): RetryPlan | "dead_letter" => {
  const used = context.store.jobs.listAttempts(active.job.id).length;
  if (used >= active.job.maxAttempts) {
    return "dead_letter";
  }
  return {
    delayMs: retryDelay(context, active.job.id, used),
    attempt: used,
    nextAttempt: used + 1,
  };
};

const deadLetter = (
  context: ServiceContext,
  active: ActiveJob,
  error: string | undefined,
): void => {
  context.store.jobs.recordIncident({
    id: randomUUID(),
    jobId: active.job.id,
    kind: "dead_letter",
    status: "open",
    ...(error === undefined ? {} : { detail: error }),
    data: { attempts: context.store.jobs.listAttempts(active.job.id).length },
  });
  settle(context.store, {
    jobId: active.job.id,
    attemptId: active.attempt.id,
    status: "dead_letter",
    attemptStatus: "failed",
    eventType: "job_dead_lettered",
    leaseToken: active.lease.token,
    ...(error === undefined ? {} : { error }),
  });
};

/**
 * Fold a worker exit into the job's final state. Runs once per worker, and
 * returns the retry the caller must schedule, if the supervisor wants one.
 */
export const settleExit = (
  context: ServiceContext,
  active: ActiveJob,
  exit: JobWorkerExit,
): RetryPlan | undefined => {
  if (active.settled) {
    return undefined;
  }
  active.settled = true;
  clearTimers(active);
  context.active.delete(active.job.id);
  const state = exitState(active, exit);
  if (state.status !== "failed" || active.leaseLost) {
    settle(context.store, {
      jobId: active.job.id,
      attemptId: active.attempt.id,
      status: state.status,
      attemptStatus: state.attemptStatus,
      eventType: `job_${state.status}`,
      leaseToken: active.lease.token,
      ...(state.error === undefined ? {} : { error: state.error }),
    });
    return undefined;
  }
  const plan = retryPlan(context, active);
  if (plan === "dead_letter") {
    deadLetter(context, active, state.error);
    return undefined;
  }
  settle(context.store, {
    jobId: active.job.id,
    attemptId: active.attempt.id,
    status: "retry_wait",
    attemptStatus: "failed",
    eventType: "job_retry_scheduled",
    leaseToken: active.lease.token,
    ...(state.error === undefined ? {} : { error: state.error }),
    data: {
      attempt: plan.attempt,
      nextAttempt: plan.nextAttempt,
      delayMs: plan.delayMs,
    },
  });
  return plan;
};
