/**
 * The job service's public shapes.
 *
 * The daemon owns jobs; the CLI and the worker reach them over the local HTTP
 * API. These types cross that boundary or describe the worker the daemon
 * starts, so they carry no Effect types: the server bootstrap's published
 * declarations stay Effect-free.
 */

import type {
  AttemptRecord,
  IncidentRecord,
  JobEventRecord,
  JobPayload,
  JobStatus,
  LeaseRecord,
  StoredJob,
} from "./job-types.js";
import type { WorkspaceStore } from "./store-types.js";

/** How one worker process ended. */
export interface JobWorkerExit {
  readonly code: number | null;
  readonly signal: string | null;
}

/** The daemon's handle on one worker process group. */
export interface JobWorkerHandle {
  /** The worker's process id, once it has started. */
  readonly pid: number | undefined;
  /** Resolves once, when the process exits. It never rejects. */
  readonly exited: Promise<JobWorkerExit>;
  /** Signal the worker's process group, so the sandbox it started dies too. */
  readonly kill: (signal: NodeJS.Signals) => void;
}

/** A started worker and the log it writes. */
export interface JobWorker {
  readonly handle: JobWorkerHandle;
  /** The worker's log file, kept on disk and stored by path. */
  readonly logFile: string;
}

/** Starts one worker per job. The daemon's own spawner re-executes the CLI. */
export interface JobWorkerSpawner {
  readonly spawn: (job: StoredJob) => JobWorker;
}

/** One job with everything the API reports about it. */
export interface JobDetail {
  readonly job: StoredJob;
  readonly lease: LeaseRecord | undefined;
  readonly attempts: readonly AttemptRecord[];
  readonly incidents: readonly IncidentRecord[];
}

/** Counts the daemon reports about its jobs, for health and metrics. */
export interface JobMetrics {
  readonly total: number;
  readonly byStatus: Readonly<Record<JobStatus, number>>;
  /** Workers this daemon is running right now. */
  readonly activeWorkers: number;
  /** Retries waiting for their backoff to elapse. */
  readonly pendingRetries: number;
  readonly lease:
    | {
        readonly jobId: string;
        readonly expiresAt: string;
      }
    | undefined;
}

/** The outcome of a job action, as the route reports it. */
export type JobResult =
  | { readonly ok: true; readonly job: StoredJob }
  | { readonly ok: false; readonly status: number; readonly error: string };

/** A request to run one orchestration. */
export interface SubmitJobInput {
  /** What to run. The service assigns the orchestration id. */
  readonly payload: Omit<JobPayload, "orchestrationId">;
  /** Deduplicates repeated submissions of the same request. */
  readonly idempotencyKey?: string;
}

/** The daemon's job service. */
export interface JobService {
  /** Queue a job and start its worker. */
  readonly submit: (input: SubmitJobInput) => JobResult;
  /** The most recent jobs. */
  readonly list: (limit?: number) => StoredJob[];
  /** One job with its lease, attempts and incidents. */
  readonly get: (id: string) => JobDetail | undefined;
  /** A job's timeline after a cursor, oldest first. */
  readonly events: (id: string, afterId: number) => JobEventRecord[];
  /** Counts for health and metrics. */
  readonly metrics: () => JobMetrics;
  /** Kill a job's worker and mark it cancelled. */
  readonly abort: (id: string) => JobResult;
  /** Run a finished job again as a new job. */
  readonly rerun: (id: string) => JobResult;
  /** Run a failed job again as a new attempt. */
  readonly retry: (id: string) => JobResult;
  /** Settle leases left by a previous daemon. Call once, at start. */
  readonly recover: () => readonly string[];
  /** Stop every worker and wait for it. */
  readonly close: () => Promise<void>;
}

/** Options for the job service. */
export interface JobServiceOptions {
  readonly store: WorkspaceStore;
  /** The workspace root the daemon owns. Jobs must run in it. */
  readonly workspace: string;
  readonly spawner: JobWorkerSpawner;
  /** Identity of the daemon session, recorded on leases. */
  readonly writer: string;
  /** How long a lease stays valid without a heartbeat. Default: 60s. */
  readonly leaseTtlMs?: number;
  /** How often the lease is refreshed. Default: 20s. */
  readonly heartbeatMs?: number;
  /** How long an aborted worker gets before SIGKILL. Default: 5s. */
  readonly killGraceMs?: number;
  /** Wall-clock bound for one job before its worker group is killed. Default: 6h. */
  readonly jobTimeoutMs?: number;
  /** Attempts per job, including the first, before it is dead-lettered. Default: 3. */
  readonly maxAttempts?: number;
  /** First retry delay; each retry doubles it. Default: 1s. */
  readonly retryBaseMs?: number;
  /** Upper bound on a retry delay. Default: 60s. */
  readonly retryMaxMs?: number;
  /** How often to look for expired leases and orphaned jobs. Default: 30s. */
  readonly reaperIntervalMs?: number;
}
