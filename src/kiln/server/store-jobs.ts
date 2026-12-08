/**
 * The job table of the workspace store, and the assembly of the full job
 * store: jobs here, leases in `store-leases`, the timeline in `store-job-log`.
 */

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { StoreError } from "./errors.js";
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
import { inImmediateTransaction, nowIso } from "./store-db.js";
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
         (id, workspace_id, kind, status, idempotency_key, payload, created_at, updated_at)
       VALUES (?, ?, ?, 'queued', ?, ?, ?, ?)`,
    ).run(
      input.id,
      workspaceId,
      input.kind,
      input.idempotencyKey ?? null,
      JSON.stringify(input.payload),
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
  setStatus: (id, status) => setStatus(db, id, status),
  ...createLeaseStore(db, workspaceId),
  ...createJobLog(db, workspaceId),
});
