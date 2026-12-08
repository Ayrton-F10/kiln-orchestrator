/**
 * The lease table: one live claim per workspace, taken with
 * `BEGIN IMMEDIATE` so two submissions can never both believe they own it.
 */

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AcquireLeaseInput,
  HeartbeatLeaseInput,
  JobStore,
  LeaseRecord,
  UpdateLeaseOwnerInput,
} from "./job-types.js";
import {
  changedRows,
  isoAfter,
  leaseFromRow,
} from "./store-job-rows.js";
import { inImmediateTransaction, nowIso } from "./store-db.js";

type LeaseOperations = Pick<
  JobStore,
  | "acquireLease"
  | "readLease"
  | "heartbeat"
  | "setLeaseOwner"
  | "releaseLease"
  | "expiredLeases"
>;

const readLeaseRow = (
  db: DatabaseSync,
  workspaceId: string,
): LeaseRecord | undefined => {
  const row = db
    .prepare("SELECT * FROM leases WHERE workspace_id = ?")
    .get(workspaceId);
  return row === undefined ? undefined : leaseFromRow(row);
};

const acquire = (
  db: DatabaseSync,
  workspaceId: string,
  input: AcquireLeaseInput,
): LeaseRecord | undefined =>
  inImmediateTransaction(db, () => {
    const timestamp = nowIso();
    const existing = readLeaseRow(db, workspaceId);
    if (existing !== undefined) {
      if (existing.expiresAt > timestamp) {
        return undefined;
      }
      // An expired lease is debris from a stopped daemon or worker. Its job is
      // settled by the caller before it acquires, so dropping it here is safe.
      db.prepare("DELETE FROM leases WHERE id = ?").run(existing.id);
    }
    const id = randomUUID();
    const token = randomUUID();
    db.prepare(
      `INSERT INTO leases
         (id, workspace_id, job_id, owner, token, acquired_at, heartbeat_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      workspaceId,
      input.jobId,
      JSON.stringify(input.owner),
      token,
      timestamp,
      timestamp,
      isoAfter(input.ttlMs),
    );
    const row = db.prepare("SELECT * FROM leases WHERE id = ?").get(id);
    if (row === undefined) {
      return undefined;
    }
    return leaseFromRow(row);
  });

const heartbeat = (
  db: DatabaseSync,
  input: HeartbeatLeaseInput,
): boolean => {
  const result = db
    .prepare("UPDATE leases SET heartbeat_at = ?, expires_at = ? WHERE token = ?")
    .run(nowIso(), isoAfter(input.ttlMs), input.token);
  return changedRows(result) > 0;
};

const setOwner = (
  db: DatabaseSync,
  input: UpdateLeaseOwnerInput,
): boolean => {
  const result = db
    .prepare("UPDATE leases SET owner = ? WHERE token = ?")
    .run(JSON.stringify(input.owner), input.token);
  return changedRows(result) > 0;
};

const release = (db: DatabaseSync, token: string): boolean => {
  const result = db.prepare("DELETE FROM leases WHERE token = ?").run(token);
  return changedRows(result) > 0;
};

const expired = (db: DatabaseSync, workspaceId: string): LeaseRecord[] =>
  db
    .prepare(
      "SELECT * FROM leases WHERE workspace_id = ? AND expires_at <= ? ORDER BY expires_at",
    )
    .all(workspaceId, nowIso())
    .map((row) => leaseFromRow(row));

/** The lease operations of one workspace store. */
export const createLeaseStore = (
  db: DatabaseSync,
  workspaceId: string,
): LeaseOperations => ({
  acquireLease: (input) => acquire(db, workspaceId, input),
  readLease: () => readLeaseRow(db, workspaceId),
  heartbeat: (input) => heartbeat(db, input),
  setLeaseOwner: (input) => setOwner(db, input),
  releaseLease: (token) => release(db, token),
  expiredLeases: () => expired(db, workspaceId),
});
