/**
 * The job timeline: numbered attempts, append-only events and supervisor
 * incidents. Events here are the job channel only; the dashboard's own event
 * log is rewritten with its state snapshot and is not a reliable cursor.
 */

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { StoreError } from "./errors.js";
import type {
  AppendJobEventInput,
  AttemptRecord,
  FinishAttemptInput,
  IncidentRecord,
  JobEventRecord,
  JobStore,
  ReadJobEventsInput,
  RecordIncidentInput,
  StartAttemptInput,
} from "./job-types.js";
import {
  attemptFromRow,
  incidentFromRow,
  insertedRowId,
  jobEventFromRow,
} from "./store-job-rows.js";
import { inImmediateTransaction, integerColumn, nowIso } from "./store-db.js";

type LogOperations = Pick<
  JobStore,
  | "startAttempt"
  | "finishAttempt"
  | "listAttempts"
  | "appendEvent"
  | "readEvents"
  | "recordIncident"
  | "listIncidents"
>;

const startAttempt = (
  db: DatabaseSync,
  input: StartAttemptInput,
): AttemptRecord =>
  inImmediateTransaction(db, () => {
    const next = db
      .prepare(
        "SELECT COALESCE(MAX(attempt), 0) AS latest FROM attempts WHERE job_id = ?",
      )
      .get(input.jobId);
    const attempt = integerColumn(next ?? {}, "latest") + 1;
    const id = randomUUID();
    db.prepare(
      `INSERT INTO attempts (id, job_id, attempt, status, started_at, data)
       VALUES (?, ?, ?, 'running', ?, ?)`,
    ).run(
      id,
      input.jobId,
      attempt,
      nowIso(),
      JSON.stringify(input.data ?? {}),
    );
    const row = db.prepare("SELECT * FROM attempts WHERE id = ?").get(id);
    if (row === undefined) {
      throw new StoreError({
        message: "An attempt disappeared immediately after it was written.",
        operation: "attempt",
      });
    }
    return attemptFromRow(row);
  });

const finishAttempt = (
  db: DatabaseSync,
  input: FinishAttemptInput,
): void => {
  db.prepare(
    "UPDATE attempts SET status = ?, finished_at = ?, error = ? WHERE id = ?",
  ).run(input.status, nowIso(), input.error ?? null, input.id);
};

const listAttempts = (db: DatabaseSync, jobId: string): AttemptRecord[] =>
  db
    .prepare("SELECT * FROM attempts WHERE job_id = ? ORDER BY attempt")
    .all(jobId)
    .map((row) => attemptFromRow(row));

const appendEvent = (
  db: DatabaseSync,
  workspaceId: string,
  input: AppendJobEventInput,
): number => {
  const result = db
    .prepare(
      `INSERT INTO events (workspace_id, channel, job_id, type, timestamp, data)
       VALUES (?, 'job', ?, ?, ?, ?)`,
    )
    .run(
      workspaceId,
      input.jobId,
      input.type,
      nowIso(),
      JSON.stringify(input.data ?? {}),
    );
  return insertedRowId(result);
};

const readEvents = (
  db: DatabaseSync,
  workspaceId: string,
  input: ReadJobEventsInput,
): JobEventRecord[] =>
  db
    .prepare(
      `SELECT * FROM events
       WHERE workspace_id = ? AND channel = 'job' AND job_id = ? AND id > ?
       ORDER BY id LIMIT ?`,
    )
    .all(
      workspaceId,
      input.jobId,
      input.afterId,
      Math.max(1, Math.floor(input.limit ?? 500)),
    )
    .map((row) => jobEventFromRow(row));

const recordIncident = (
  db: DatabaseSync,
  workspaceId: string,
  input: RecordIncidentInput,
): IncidentRecord => {
  const timestamp = nowIso();
  db.prepare(
    `INSERT INTO incidents
       (id, workspace_id, job_id, kind, status, detail, data, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       status = excluded.status,
       detail = excluded.detail,
       data = excluded.data,
       updated_at = excluded.updated_at`,
  ).run(
    input.id,
    workspaceId,
    input.jobId ?? null,
    input.kind,
    input.status,
    input.detail ?? null,
    JSON.stringify(input.data ?? {}),
    timestamp,
    timestamp,
  );
  const row = db.prepare("SELECT * FROM incidents WHERE id = ?").get(input.id);
  if (row === undefined) {
    throw new StoreError({
      message: "An incident disappeared immediately after it was written.",
      operation: "incident",
    });
  }
  return incidentFromRow(row);
};

const listIncidents = (db: DatabaseSync, jobId: string): IncidentRecord[] =>
  db
    .prepare(
      "SELECT * FROM incidents WHERE job_id = ? ORDER BY created_at DESC",
    )
    .all(jobId)
    .map((row) => incidentFromRow(row));

/** The timeline operations of one workspace store. */
export const createJobLog = (
  db: DatabaseSync,
  workspaceId: string,
): LogOperations => ({
  startAttempt: (input) => startAttempt(db, input),
  finishAttempt: (input) => {
    finishAttempt(db, input);
  },
  listAttempts: (jobId) => listAttempts(db, jobId),
  appendEvent: (input) => appendEvent(db, workspaceId, input),
  readEvents: (input) => readEvents(db, workspaceId, input),
  recordIncident: (input) => recordIncident(db, workspaceId, input),
  listIncidents: (jobId) => listIncidents(db, jobId),
});
