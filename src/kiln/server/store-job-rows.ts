/**
 * Decoding for the job tables of the workspace store.
 *
 * Rows hold JSON payloads beside their indexed columns, so every reader is a
 * boundary: a malformed value is reported as a `StoreError` naming the field,
 * never silently dropped or coerced.
 */

import { DateTime } from "effect";
import { describeCause, StoreError } from "./errors.js";
import { integerColumn, textColumn } from "./store-db.js";
import { isRecord } from "./store-types.js";
import { JOB_STATUSES } from "./job-types.js";
import type {
  AttemptRecord,
  AttemptStatus,
  IncidentRecord,
  JobEventRecord,
  JobPayload,
  JobStatus,
  LeaseOwner,
  LeaseRecord,
  StoredJob,
} from "./job-types.js";

const malformed = (field: string): StoreError =>
  new StoreError({
    message: `The stored ${field} is malformed.`,
    operation: "decode",
  });

/** The current time plus `ms`, as the ISO string the tables compare. */
export const isoAfter = (ms: number): string =>
  DateTime.formatIso(DateTime.add(DateTime.unsafeNow(), { millis: ms }));

/** A statement's changed-row count as a number. */
export const changedRows = (result: {
  readonly changes: number | bigint;
}): number => Number(result.changes);

/** A statement's inserted rowid as a number. */
export const insertedRowId = (result: {
  readonly lastInsertRowid: number | bigint;
}): number => Number(result.lastInsertRowid);

/** Parse JSON text into a record, or fail naming the field. */
export const parseRecordText = (
  text: string,
  field: string,
): Record<string, unknown> => {
  const parsed: { ok: true; value: unknown } | { ok: false; message: string } =
    (() => {
      try {
        return { ok: true, value: JSON.parse(text) };
      } catch (error) {
        return { ok: false, message: describeCause(error) };
      }
    })();
  if (!parsed.ok) {
    throw new StoreError({
      message: `The stored ${field} is not valid JSON: ${parsed.message}`,
      operation: "decode",
    });
  }
  if (!isRecord(parsed.value)) {
    throw malformed(field);
  }
  return parsed.value;
};

const optionalText = (
  row: Record<string, unknown>,
  key: string,
): string | undefined => {
  const value = row[key];
  return typeof value === "string" ? value : undefined;
};

const parseStatus = (text: string): JobStatus => {
  const status = JOB_STATUSES.find((candidate) => candidate === text);
  if (status === undefined) {
    throw malformed(`job status ${JSON.stringify(text)}`);
  }
  return status;
};

const parsePayload = (text: string): JobPayload => {
  const raw = parseRecordText(text, "job payload");
  const { cwd, taskFile, orchestrationId, flags, name, ofJob } = raw;
  if (
    typeof cwd !== "string" ||
    typeof taskFile !== "string" ||
    typeof orchestrationId !== "string" ||
    !isRecord(flags)
  ) {
    throw malformed("job payload");
  }
  return {
    cwd,
    taskFile,
    orchestrationId,
    flags,
    ...(typeof name === "string" ? { name } : {}),
    ...(typeof ofJob === "string" ? { ofJob } : {}),
  };
};

/** One job row. */
export const jobFromRow = (row: Record<string, unknown>): StoredJob => ({
  id: textColumn(row, "id"),
  workspaceId: textColumn(row, "workspace_id"),
  kind: textColumn(row, "kind"),
  status: parseStatus(textColumn(row, "status")),
  idempotencyKey: optionalText(row, "idempotency_key"),
  payload: parsePayload(textColumn(row, "payload")),
  maxAttempts: integerColumn(row, "max_attempts") || 3,
  createdAt: textColumn(row, "created_at"),
  updatedAt: textColumn(row, "updated_at"),
});

const parseOwner = (text: string): LeaseOwner => {
  const raw = parseRecordText(text, "lease owner");
  const { host, session, pid, pgid } = raw;
  if (typeof host !== "string" || typeof session !== "string") {
    throw malformed("lease owner");
  }
  return {
    host,
    session,
    ...(typeof pid === "number" ? { pid } : {}),
    ...(typeof pgid === "number" ? { pgid } : {}),
  };
};

/** One lease row. */
export const leaseFromRow = (row: Record<string, unknown>): LeaseRecord => ({
  id: textColumn(row, "id"),
  workspaceId: textColumn(row, "workspace_id"),
  jobId: textColumn(row, "job_id"),
  owner: parseOwner(textColumn(row, "owner")),
  token: textColumn(row, "token"),
  acquiredAt: textColumn(row, "acquired_at"),
  heartbeatAt: textColumn(row, "heartbeat_at"),
  expiresAt: textColumn(row, "expires_at"),
});

const ATTEMPT_STATUSES: readonly AttemptStatus[] = [
  "running",
  "succeeded",
  "failed",
  "cancelled",
  "interrupted",
];

const parseAttemptStatus = (text: string): AttemptStatus => {
  const status = ATTEMPT_STATUSES.find((candidate) => candidate === text);
  if (status === undefined) {
    throw malformed(`attempt status ${JSON.stringify(text)}`);
  }
  return status;
};

/** One attempt row. */
export const attemptFromRow = (
  row: Record<string, unknown>,
): AttemptRecord => ({
  id: textColumn(row, "id"),
  jobId: textColumn(row, "job_id"),
  attempt: integerColumn(row, "attempt"),
  status: parseAttemptStatus(textColumn(row, "status")),
  startedAt: textColumn(row, "started_at"),
  finishedAt: optionalText(row, "finished_at"),
  error: optionalText(row, "error"),
  data: parseRecordText(textColumn(row, "data"), "attempt data"),
});

/** One job timeline row. */
export const jobEventFromRow = (
  row: Record<string, unknown>,
): JobEventRecord => ({
  id: integerColumn(row, "id"),
  workspaceId: textColumn(row, "workspace_id"),
  channel: textColumn(row, "channel"),
  runId: optionalText(row, "run_id"),
  jobId: optionalText(row, "job_id"),
  type: textColumn(row, "type"),
  timestamp: textColumn(row, "timestamp"),
  data: parseRecordText(textColumn(row, "data"), "job event"),
});

/** One incident row. */
export const incidentFromRow = (
  row: Record<string, unknown>,
): IncidentRecord => ({
  id: textColumn(row, "id"),
  workspaceId: textColumn(row, "workspace_id"),
  jobId: optionalText(row, "job_id"),
  kind: textColumn(row, "kind"),
  status: textColumn(row, "status"),
  detail: optionalText(row, "detail"),
  data: parseRecordText(textColumn(row, "data"), "incident data"),
  createdAt: textColumn(row, "created_at"),
  updatedAt: textColumn(row, "updated_at"),
});
