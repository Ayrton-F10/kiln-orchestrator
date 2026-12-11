/**
 * The job service's in-process state and the small store helpers every part of
 * it shares: one map of active workers, keyed by job id.
 */

import { hostname } from "node:os";
import type {
  AttemptRecord,
  AttemptStatus,
  LeaseOwner,
  LeaseRecord,
  StoredJob,
} from "./job-types.js";
import type {
  JobServiceOptions,
  JobWorker,
  JobWorkerSpawner,
} from "./job-service-types.js";
import { nowIso } from "./store-db.js";
import type { WorkspaceStore } from "./store-types.js";

/** One worker the daemon is tracking. */
export interface ActiveJob {
  readonly job: StoredJob;
  readonly lease: LeaseRecord;
  readonly attempt: AttemptRecord;
  readonly worker: JobWorker;
  /** The wall-clock bound this worker runs under. */
  readonly timeoutMs: number;
  cancelled: boolean;
  /** The job's wall-clock bound passed; the exit settles it as a timeout. */
  timedOut: boolean;
  leaseLost: boolean;
  settled: boolean;
  heartbeat: ReturnType<typeof setInterval> | undefined;
  killTimer: ReturnType<typeof setTimeout> | undefined;
  timeoutTimer: ReturnType<typeof setTimeout> | undefined;
}

/** Everything one job service instance owns. */
export interface ServiceContext {
  readonly store: WorkspaceStore;
  readonly workspace: string;
  readonly spawner: JobWorkerSpawner;
  readonly writer: string;
  readonly host: string;
  readonly leaseTtlMs: number;
  readonly heartbeatMs: number;
  readonly killGraceMs: number;
  readonly jobTimeoutMs: number;
  readonly maxAttempts: number;
  readonly retryBaseMs: number;
  readonly retryMaxMs: number;
  readonly reaperIntervalMs: number;
  readonly active: Map<string, ActiveJob>;
  /** Retries waiting for their backoff timer, keyed by job id. */
  readonly retries: Map<string, ReturnType<typeof setTimeout>>;
  /** The periodic lease reaper, while the service is open. */
  reaper: ReturnType<typeof setInterval> | undefined;
}

/** The lease owner for this daemon, with the worker's pid once known. */
export const leaseOwner = (
  context: ServiceContext,
  pid?: number,
): LeaseOwner => ({
  host: context.host,
  session: context.writer,
  ...(pid === undefined ? {} : { pid, pgid: pid }),
});

/** Append one job timeline event. */
export const appendEvent = (
  store: WorkspaceStore,
  input: {
    readonly jobId: string;
    readonly type: string;
    readonly data?: Record<string, unknown>;
  },
): void => {
  store.jobs.appendEvent({
    jobId: input.jobId,
    type: input.type,
    ...(input.data === undefined ? {} : { data: input.data }),
  });
};

/** Finish one attempt with an outcome. */
export const closeAttempt = (
  store: WorkspaceStore,
  input: {
    readonly id: string;
    readonly status: AttemptStatus;
    readonly error?: string;
  },
): void => {
  store.jobs.finishAttempt({
    id: input.id,
    status: input.status,
    ...(input.error === undefined ? {} : { error: input.error }),
  });
};

/** Settle every open attempt of a job that no worker reports anymore. */
export const closeOpenAttempts = (
  store: WorkspaceStore,
  input: {
    readonly jobId: string;
    readonly status: AttemptStatus;
    readonly error?: string;
  },
): void => {
  for (const attempt of store.jobs.listAttempts(input.jobId)) {
    if (attempt.status !== "running") {
      continue;
    }
    closeAttempt(store, {
      id: attempt.id,
      status: input.status,
      ...(input.error === undefined ? {} : { error: input.error }),
    });
  }
};

/** The workspace's lease, when it has not expired. */
export const liveLease = (store: WorkspaceStore): LeaseRecord | undefined => {
  const lease = store.jobs.readLease();
  return lease !== undefined && lease.expiresAt > nowIso() ? lease : undefined;
};

/** Stop a worker's heartbeat, kill timer and timeout. */
export const clearTimers = (active: ActiveJob): void => {
  if (active.heartbeat !== undefined) {
    clearInterval(active.heartbeat);
  }
  if (active.killTimer !== undefined) {
    clearTimeout(active.killTimer);
  }
  if (active.timeoutTimer !== undefined) {
    clearTimeout(active.timeoutTimer);
  }
};

/** The service's mutable state, built from its public options. */
export const createServiceContext = (
  options: JobServiceOptions,
): ServiceContext => ({
  store: options.store,
  workspace: options.workspace,
  spawner: options.spawner,
  writer: options.writer,
  host: hostname(),
  leaseTtlMs: options.leaseTtlMs ?? 60_000,
  heartbeatMs: options.heartbeatMs ?? 20_000,
  killGraceMs: options.killGraceMs ?? 5000,
  jobTimeoutMs: options.jobTimeoutMs ?? 6 * 60 * 60 * 1000,
  maxAttempts: options.maxAttempts ?? 3,
  retryBaseMs: options.retryBaseMs ?? 1000,
  retryMaxMs: options.retryMaxMs ?? 60_000,
  reaperIntervalMs: options.reaperIntervalMs ?? 30_000,
  active: new Map(),
  retries: new Map(),
  reaper: undefined,
});
