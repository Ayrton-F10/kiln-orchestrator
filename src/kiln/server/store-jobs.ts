/**
 * The job table of the workspace store, and the assembly of the full job
 * store: jobs here, leases in `store-leases`, the timeline in `store-job-log`.
 */

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { StoreError } from "./errors.js";
import { JOB_STATUSES } from "./job-types.js";
import type {
  CreatedJob,
  CreateJobInput,
  JobStore,
  JobStatus,
  StoredJob,
} from "./job-types.js";
import { changedRows, jobFromRow } from "./store-job-rows.js";
import { createJobLog } from "./store-job-log.js";
import { createLeaseStore } from "./store-leases.js";
import {
  inImmediateTransaction,
  integerColumn,
  nowIso,
  textColumn,
} from "./store-db.js";
import { ensureWorkspaceRow } from "./store-sql-rows.js";

/** Read one job row by id. */
export const readJob = (
  db: DatabaseSync,
  id: string,
): StoredJob | undefined => {
  const row = db.prepare("SELECT * FROM jobs WHERE id = ?").get(id);
  return row === undefined ? undefined : jobFromRow(row);
};

const createJob = (
  db: DatabaseSync,
  workspaceId: string,
  input: CreateJobInput,
): CreatedJob =>
  inImmediateTransaction(db, () => {
    if (input.idempotencyKey !== undefined) {
      const existing = db
        .prepare(
          "SELECT * FROM jobs WHERE workspace_id = ? AND idempotency_key = ?",
        )
        .get(workspaceId, input.idempotencyKey);
      if (existing !== undefined) {
        return { job: jobFromRow(existing), reused: true };
      }
    }
    ensureWorkspaceRow(db, workspaceId);
    const timestamp = nowIso();
    db.prepare(
      `INSERT INTO jobs
         (id, workspace_id, kind, status, idempotency_key, payload, max_attempts, created_at, updated_at)
       VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?)`,
    ).run(
      input.id,
      workspaceId,
      input.kind,
      input.idempotencyKey ?? null,
      JSON.stringify(input.payload),
      input.maxAttempts ?? 3,
      timestamp,
      timestamp,
    );
    const job = readJob(db, input.id);
    if (job === undefined) {
      throw new StoreError({
        message: "A job disappeared immediately after it was written.",
        operation: "job",
      });
    }
    return { job, reused: false };
  });

const listJobs = (
  db: DatabaseSync,
  workspaceId: string,
  limit: number,
): StoredJob[] =>
  db
    .prepare(
      "SELECT * FROM jobs WHERE workspace_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?",
    )
    .all(workspaceId, Math.max(1, Math.floor(limit)))
    .map((row) => jobFromRow(row));

/** Jobs that have not reached a terminal state, for startup recovery. */
const listOpenJobs = (db: DatabaseSync, workspaceId: string): StoredJob[] =>
  db
    .prepare(
      `SELECT * FROM jobs
       WHERE workspace_id = ?
         AND status IN ('queued', 'leased', 'running', 'retry_wait')
       ORDER BY created_at`,
    )
    .all(workspaceId)
    .map((row) => jobFromRow(row));

/**
 * Delete a job that never ran, with any events recorded for it. A submission
 * the service rejects must not leave a row that can never settle.
 */
const removeJob = (db: DatabaseSync, id: string): boolean =>
  inImmediateTransaction(db, () => {
    db.prepare("DELETE FROM events WHERE job_id = ? AND channel = 'job'").run(
      id,
    );
    const result = db.prepare("DELETE FROM jobs WHERE id = ?").run(id);
    return changedRows(result) > 0;
  });

/** Count jobs by state, with every known state present. */
const statusCounts = (
  db: DatabaseSync,
  workspaceId: string,
): Readonly<Record<JobStatus, number>> => {
  const counts: Record<JobStatus, number> = {
    queued: 0,
    leased: 0,
    running: 0,
    succeeded: 0,
    failed: 0,
    cancelled: 0,
    retry_wait: 0,
    dead_letter: 0,
  };
  for (const row of db
    .prepare(
      "SELECT status, COUNT(*) AS total FROM jobs WHERE workspace_id = ? GROUP BY status",
    )
    .all(workspaceId)) {
    const text = textColumn(row, "status");
    const status = JOB_STATUSES.find((candidate) => candidate === text);
    if (status !== undefined) {
      counts[status] = integerColumn(row, "total");
    }
  }
  return counts;
};

const setStatus = (
  db: DatabaseSync,
  id: string,
  status: JobStatus,
): StoredJob | undefined => {
  const result = db
    .prepare("UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?")
    .run(status, nowIso(), id);
  return changedRows(result) === 0 ? undefined : readJob(db, id);
};

const setMaxAttempts = (
  db: DatabaseSync,
  id: string,
  maxAttempts: number,
): boolean => {
  const result = db
    .prepare("UPDATE jobs SET max_attempts = ?, updated_at = ? WHERE id = ?")
    .run(Math.max(1, Math.floor(maxAttempts)), nowIso(), id);
  return changedRows(result) > 0;
};

/** A new job id. */
export const newJobId = (): string => randomUUID();

/** The job tables of one workspace store. */
export const createJobStore = (
  db: DatabaseSync,
  workspaceId: string,
): JobStore => ({
  create: (input) => createJob(db, workspaceId, input),
  read: (id) => readJob(db, id),
  list: (limit) => listJobs(db, workspaceId, limit),
  listOpen: () => listOpenJobs(db, workspaceId),
  statusCounts: () => statusCounts(db, workspaceId),
  remove: (id) => removeJob(db, id),
  setStatus: (id, status) => setStatus(db, id, status),
  setMaxAttempts: (id, maxAttempts) => setMaxAttempts(db, id, maxAttempts),
  ...createLeaseStore(db, workspaceId),
  ...createJobLog(db, workspaceId),
});
