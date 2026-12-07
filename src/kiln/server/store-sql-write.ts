/**
 * Replace the dashboard state held in the SQLite store.
 *
 * Every save writes the whole state in one `BEGIN IMMEDIATE` transaction: the
 * registry flushes a snapshot, and each table is cleared and refilled so a row
 * deleted from the dashboard also leaves the store.
 */

import type { DatabaseSync } from "node:sqlite";
import { emptyPersistedState } from "../../dashboard/state-format.js";
import type { PersistedState } from "../../dashboard/state-format.js";
import { inImmediateTransaction, nowIso } from "./store-db.js";
import { readWorkspace } from "./store-sql-rows.js";

/** The tables a save replaces, apart from the dashboard event log. */
const REPLACED_TABLES = [
  "runs",
  "orchestration_plans",
  "orchestration_history",
  "launches",
  "work_graph",
  "active_orchestrations",
] as const;

/** The values one save writes beside the state. */
export interface WriteStateInput {
  readonly workspaceId: string;
  readonly state: PersistedState;
  readonly path?: string;
  readonly stateError?: string;
  readonly stateReadOnly?: boolean;
}

const recordText = (record: Record<string, unknown>, key: string): string => {
  const value = record[key];
  return typeof value === "string" ? value : "";
};

const recordNumber = (record: Record<string, unknown>, key: string): number => {
  const value = record[key];
  return typeof value === "number" ? value : 0;
};

const writeWorkspaceRow = (db: DatabaseSync, input: WriteStateInput): void => {
  db.prepare(
    `INSERT INTO workspaces
       (workspace_id, path, generation, writer, state_error, state_read_only, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(workspace_id) DO UPDATE SET
       path = COALESCE(excluded.path, workspaces.path),
       generation = excluded.generation,
       writer = excluded.writer,
       state_error = excluded.state_error,
       state_read_only = excluded.state_read_only,
       updated_at = excluded.updated_at`,
  ).run(
    input.workspaceId,
    input.path ?? null,
    input.state.generation,
    input.state.writer,
    input.stateError ?? null,
    input.stateReadOnly === true ? 1 : 0,
    nowIso(),
  );
};

/** Ensure the workspace row exists before an import marker references it. */
const ensureWorkspace = (
  db: DatabaseSync,
  workspaceId: string,
  path: string | undefined,
): void => {
  if (readWorkspace(db, workspaceId) !== undefined) {
    return;
  }
  writeWorkspaceRow(db, {
    workspaceId,
    state: emptyPersistedState(),
    ...(path === undefined ? {} : { path }),
  });
};

const clearRows = (db: DatabaseSync, workspaceId: string): void => {
  for (const table of REPLACED_TABLES) {
    db.prepare(`DELETE FROM ${table} WHERE workspace_id = ?`).run(workspaceId);
  }
  db.prepare(
    "DELETE FROM events WHERE workspace_id = ? AND channel = 'dashboard'",
  ).run(workspaceId);
};

const writeRuns = (
  db: DatabaseSync,
  workspaceId: string,
  runs: PersistedState["runs"],
): void => {
  const insert = db.prepare(
    `INSERT INTO runs
       (workspace_id, run_id, label, status, iteration, started_at, finished_at, data, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const run of runs) {
    insert.run(
      workspaceId,
      recordText(run, "runId"),
      recordText(run, "label"),
      recordText(run, "status"),
      recordNumber(run, "iteration"),
      recordText(run, "startedAt"),
      recordText(run, "finishedAt") || null,
      JSON.stringify(run),
      nowIso(),
    );
  }
};

const writePlans = (
  db: DatabaseSync,
  workspaceId: string,
  plans: PersistedState["plans"],
): void => {
  const insert = db.prepare(
    `INSERT INTO orchestration_plans
       (workspace_id, orchestration_id, created_at, data)
     VALUES (?, ?, ?, ?)`,
  );
  for (const plan of plans) {
    insert.run(
      workspaceId,
      plan.orchestrationId,
      plan.createdAt,
      JSON.stringify(plan),
    );
  }
};

const writeHistoryEntries = (
  db: DatabaseSync,
  workspaceId: string,
  entries: PersistedState["orchestrationHistory"],
): void => {
  const insert = db.prepare(
    `INSERT INTO orchestration_history
       (workspace_id, orchestration_id, archived, data)
     VALUES (?, ?, ?, ?)`,
  );
  for (const entry of entries) {
    insert.run(
      workspaceId,
      entry.orchestrationId,
      entry.archived ? 1 : 0,
      JSON.stringify(entry),
    );
  }
};

const writeLaunches = (
  db: DatabaseSync,
  workspaceId: string,
  launches: PersistedState["launches"],
): void => {
  const insert = db.prepare(
    "INSERT INTO launches (workspace_id, id, data) VALUES (?, ?, ?)",
  );
  for (const [id, launch] of launches) {
    insert.run(workspaceId, id, JSON.stringify(launch));
  }
};

const writeGraph = (
  db: DatabaseSync,
  workspaceId: string,
  graph: PersistedState["graph"],
): void => {
  const insert = db.prepare(
    `INSERT INTO work_graph
       (workspace_id, change_id, position, data)
     VALUES (?, ?, ?, ?)`,
  );
  for (const [position, change] of graph.entries()) {
    insert.run(workspaceId, change.changeId, position, JSON.stringify(change));
  }
};

const writeActiveOrchestrations = (
  db: DatabaseSync,
  workspaceId: string,
  owners: PersistedState["activeOrchestrations"],
): void => {
  const insert = db.prepare(
    `INSERT INTO active_orchestrations
       (workspace_id, orchestration_id, data)
     VALUES (?, ?, ?)`,
  );
  for (const [id, owner] of owners) {
    insert.run(workspaceId, id, JSON.stringify(owner));
  }
};

const writeHistory = (
  db: DatabaseSync,
  workspaceId: string,
  history: PersistedState["history"],
): void => {
  const insert = db.prepare(
    `INSERT INTO events
       (workspace_id, channel, run_id, type, timestamp, data)
     VALUES (?, 'dashboard', ?, ?, ?, ?)`,
  );
  for (const event of history) {
    insert.run(
      workspaceId,
      event.runId,
      event.type,
      String(event.timestamp),
      JSON.stringify(event),
    );
  }
};

/** Replace a workspace's dashboard tables with `input.state`. */
export const writePersistedState = (
  db: DatabaseSync,
  input: WriteStateInput,
): void => {
  inImmediateTransaction(db, () => {
    writeWorkspaceRow(db, input);
    clearRows(db, input.workspaceId);
    writeRuns(db, input.workspaceId, input.state.runs);
    writePlans(db, input.workspaceId, input.state.plans);
    writeHistoryEntries(db, input.workspaceId, input.state.orchestrationHistory);
    writeLaunches(db, input.workspaceId, input.state.launches);
    writeGraph(db, input.workspaceId, input.state.graph);
    writeActiveOrchestrations(
      db,
      input.workspaceId,
      input.state.activeOrchestrations,
    );
    writeHistory(db, input.workspaceId, input.state.history);
  });
};

/** Record an import-once marker. */
export const recordImport = (
  db: DatabaseSync,
  workspaceId: string,
  marker: string,
): void => {
  inImmediateTransaction(db, () => {
    // A fresh store records no workspace row until its first write. The marker
    // has a foreign key to that row, so create it first; otherwise marking an
    // empty legacy import as done would fail.
    ensureWorkspace(db, workspaceId, undefined);
    db.prepare(
      `INSERT INTO store_imports (workspace_id, marker, imported_at)
       VALUES (?, ?, ?)
       ON CONFLICT(workspace_id, marker) DO UPDATE SET imported_at = excluded.imported_at`,
    ).run(workspaceId, marker, nowIso());
  });
};
