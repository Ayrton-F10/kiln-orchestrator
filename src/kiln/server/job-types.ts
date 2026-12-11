/**
 * The job service's durable records.
 *
 * A job is one orchestration launch owned by the local server. Its rows live
 * in the workspace store's coordination tables (`jobs`, `leases`, `attempts`,
 * `events`, `incidents`), so a submitted job survives the CLI that submitted
 * it and the daemon that runs it. Logs, diffs and reports stay on disk; a job
 * stores only their paths and its own small payload.
 */

/** The job state machine. `retry_wait` and `dead_letter` are the supervisor's. */
export const JOB_STATUSES = [
  "queued",
  "leased",
  "running",
  "succeeded",
  "failed",
  "cancelled",
  "retry_wait",
  "dead_letter",
] as const;

/** One state of a job. */
export type JobStatus = (typeof JOB_STATUSES)[number];

/** Whether a job can no longer change state by itself. */
export const isTerminalJobStatus = (status: JobStatus): boolean =>
  status === "succeeded" ||
  status === "failed" ||
  status === "cancelled" ||
  status === "dead_letter";

/** What a job runs: one orchestration over a task document in a workspace. */
export interface JobPayload {
  /** Workspace root the orchestration runs in. */
  readonly cwd: string;
  /** Task document, relative to `cwd`. */
  readonly taskFile: string;
  /** CLI flags the orchestration resolved its config from, minus `local`. */
  readonly flags: Readonly<Record<string, unknown>>;
  /** Display name for the orchestration. */
  readonly name?: string;
  /** Orchestration id shared by every run the job produces. */
  readonly orchestrationId: string;
  /** The job this one reruns or retries, when it is not the first. */
  readonly ofJob?: string;
}

/** One job as stored. */
export interface StoredJob {
  readonly id: string;
  readonly workspaceId: string;
  readonly kind: string;
  readonly status: JobStatus;
  readonly idempotencyKey: string | undefined;
  readonly payload: JobPayload;
  /** How many attempts the supervisor may make, including the first. */
  readonly maxAttempts: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Who holds a lease: the daemon process and the worker it started. */
export interface LeaseOwner {
  /** The worker's process id, once it has started. */
  readonly pid?: number;
  /** The worker's process group, killed as a unit on abort. */
  readonly pgid?: number;
  /** Host name, so a lease from another machine is never mistaken for ours. */
  readonly host: string;
  /** The daemon session that took the lease. */
  readonly session: string;
}

/** One workspace's live orchestration claim. At most one exists per workspace. */
export interface LeaseRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly jobId: string;
  readonly owner: LeaseOwner;
  readonly token: string;
  readonly acquiredAt: string;
  readonly heartbeatAt: string;
  readonly expiresAt: string;
}

/** How one attempt at a job ended. */
export type AttemptStatus =
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "interrupted";

/** One try at a job, numbered from one. A retry adds another. */
export interface AttemptRecord {
  readonly id: string;
  readonly jobId: string;
  readonly attempt: number;
  readonly status: AttemptStatus;
  readonly startedAt: string;
  readonly finishedAt: string | undefined;
  readonly error: string | undefined;
  readonly data: Record<string, unknown>;
}

/** One append-only job timeline entry. */
export interface JobEventRecord {
  readonly id: number;
  readonly workspaceId: string;
  readonly channel: string;
  readonly runId: string | undefined;
  readonly jobId: string | undefined;
  readonly type: string;
  readonly timestamp: string;
  readonly data: Record<string, unknown>;
}

/** One supervisor case attached to a job. */
export interface IncidentRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly jobId: string | undefined;
  readonly kind: string;
  readonly status: string;
  readonly detail: string | undefined;
  readonly data: Record<string, unknown>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Create a job, reusing an existing one with the same idempotency key. */
export interface CreateJobInput {
  readonly id: string;
  readonly kind: string;
  readonly payload: JobPayload;
  readonly idempotencyKey?: string;
  /** How many attempts the supervisor may make. Defaults to the store's. */
  readonly maxAttempts?: number;
}

/** The result of creating a job: the row, and whether it already existed. */
export interface CreatedJob {
  readonly job: StoredJob;
  readonly reused: boolean;
}

/** Take the workspace lease for a job, or fail when a live one exists. */
export interface AcquireLeaseInput {
  readonly jobId: string;
  readonly owner: LeaseOwner;
  /** How long the lease stays valid without a heartbeat. */
  readonly ttlMs: number;
}

/** Refresh a lease's heartbeat and expiry. */
export interface HeartbeatLeaseInput {
  readonly token: string;
  readonly ttlMs: number;
}

/** Record the worker's process identity once it has started. */
export interface UpdateLeaseOwnerInput {
  readonly token: string;
  readonly owner: LeaseOwner;
}

/** Start a numbered attempt for a job. */
export interface StartAttemptInput {
  readonly jobId: string;
  readonly data?: Record<string, unknown>;
}

/** Finish an attempt with its outcome. */
export interface FinishAttemptInput {
  readonly id: string;
  readonly status: AttemptStatus;
  readonly error?: string;
}

/** Append one job timeline event. */
export interface AppendJobEventInput {
  readonly jobId: string;
  readonly type: string;
  readonly data?: Record<string, unknown>;
}

/** Read a job's timeline after a cursor. */
export interface ReadJobEventsInput {
  readonly jobId: string;
  readonly afterId: number;
  readonly limit?: number;
}

/** Record a supervisor case. */
export interface RecordIncidentInput {
  readonly id: string;
  readonly jobId: string | undefined;
  readonly kind: string;
  readonly status: string;
  readonly detail?: string;
  readonly data?: Record<string, unknown>;
}

/**
 * The job tables of one workspace store.
 *
 * Every method is synchronous, like the rest of the store: `node:sqlite` has a
 * synchronous API, and the daemon is the only writer for its workspace. A
 * method that races with another writer (lease acquisition) runs in
 * `BEGIN IMMEDIATE`.
 */
export interface JobStore {
  /** Create a job in `queued`, or return the one with the same idempotency key. */
  readonly create: (input: CreateJobInput) => CreatedJob;
  /** Read one job by id. */
  readonly read: (id: string) => StoredJob | undefined;
  /** The most recent jobs, newest first. */
  readonly list: (limit: number) => StoredJob[];
  /** Jobs that are still running or leased, for startup recovery. */
  readonly listOpen: () => StoredJob[];
  /** How many jobs are in each state, for health and metrics. */
  readonly statusCounts: () => Readonly<Record<JobStatus, number>>;
  /** Delete a job and its job-channel events. Returns whether it existed. */
  readonly remove: (id: string) => boolean;
  /** Move a job to a new status. Returns undefined when it does not exist. */
  readonly setStatus: (id: string, status: JobStatus) => StoredJob | undefined;
  /** Raise the attempt budget after a person asks for another try. */
  readonly setMaxAttempts: (id: string, maxAttempts: number) => boolean;
  /** Take the workspace lease for a job; undefined when a live one exists. */
  readonly acquireLease: (input: AcquireLeaseInput) => LeaseRecord | undefined;
  /** The workspace's lease, live or expired. */
  readonly readLease: () => LeaseRecord | undefined;
  /** Whether the lease was refreshed; false when it is gone. */
  readonly heartbeat: (input: HeartbeatLeaseInput) => boolean;
  /** Record the worker process on the current lease. */
  readonly setLeaseOwner: (input: UpdateLeaseOwnerInput) => boolean;
  /** Drop the lease held by this token. */
  readonly releaseLease: (token: string) => boolean;
  /** Every lease whose expiry has passed. They stay until the caller drops them. */
  readonly expiredLeases: () => LeaseRecord[];
  /** Start the next numbered attempt. */
  readonly startAttempt: (input: StartAttemptInput) => AttemptRecord;
  /** Finish an attempt. */
  readonly finishAttempt: (input: FinishAttemptInput) => void;
  /** A job's attempts, oldest first. */
  readonly listAttempts: (jobId: string) => AttemptRecord[];
  /** Append one timeline event and return its id. */
  readonly appendEvent: (input: AppendJobEventInput) => number;
  /** A job's timeline after a cursor, oldest first. */
  readonly readEvents: (input: ReadJobEventsInput) => JobEventRecord[];
  /** Record or update a supervisor case. */
  readonly recordIncident: (input: RecordIncidentInput) => IncidentRecord;
  /** A job's supervisor cases, newest first. */
  readonly listIncidents: (jobId: string) => IncidentRecord[];
}
