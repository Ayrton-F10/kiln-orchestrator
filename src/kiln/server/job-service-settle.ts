/**
 * Settling jobs: recording a final state, closing an abandoned lease, and
 * folding a worker's exit into the job row.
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
import type { WorkspaceStore } from "./store-types.js";

interface SettleInput {
  readonly jobId: string;
  readonly attemptId: string | undefined;
  readonly status: JobStatus;
  readonly attemptStatus: AttemptStatus;
  readonly eventType: string;
  readonly leaseToken: string;
  readonly error?: string;
}

/** Record a job's final state: attempt, job status, event, then lease. */
export const settle = (store: WorkspaceStore, input: SettleInput): void => {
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
    },
  });
  if (input.leaseToken !== "") {
    store.jobs.releaseLease(input.leaseToken);
  }
};

/**
 * Settle a lease whose worker is gone. A lease left behind by a stopped
 * daemon keeps its job looking active forever unless it is closed here.
 */
export const interruptLease = (
  store: WorkspaceStore,
  lease: LeaseRecord,
  reason: string,
): void => {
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
    status: "failed",
    attemptStatus: "interrupted",
    eventType: "job_interrupted",
    leaseToken: lease.token,
    error: reason,
  });
};

interface ExitState {
  readonly status: JobStatus;
  readonly attemptStatus: AttemptStatus;
  readonly error: string | undefined;
}

/** The final state a worker exit implies, given an abort or a lost lease. */
const exitState = (active: ActiveJob, exit: JobWorkerExit): ExitState => {
  if (active.cancelled) {
    return { status: "cancelled", attemptStatus: "cancelled", error: undefined };
  }
  if (active.leaseLost) {
    return {
      status: "failed",
      attemptStatus: "failed",
      error: "The workspace lease was lost while the worker ran.",
    };
  }
  if (exit.code === 0) {
    return { status: "succeeded", attemptStatus: "succeeded", error: undefined };
  }
  return {
    status: "failed",
    attemptStatus: "failed",
    error: `The worker exited with code ${String(exit.code ?? exit.signal)}. Log: ${active.worker.logFile}`,
  };
};

/** Fold a worker exit into the job's final state. Runs once per worker. */
export const settleExit = (
  context: ServiceContext,
  active: ActiveJob,
  exit: JobWorkerExit,
): void => {
  if (active.settled) {
    return;
  }
  active.settled = true;
  clearTimers(active);
  context.active.delete(active.job.id);
  const state = exitState(active, exit);
  settle(context.store, {
    jobId: active.job.id,
    attemptId: active.attempt.id,
    status: state.status,
    attemptStatus: state.attemptStatus,
    eventType: `job_${state.status}`,
    leaseToken: active.lease.token,
    ...(state.error === undefined ? {} : { error: state.error }),
  });
};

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
