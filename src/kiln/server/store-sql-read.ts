/**
 * Read the dashboard state held in the SQLite store.
 *
 * Runs, plans, history, tags, launches and the work graph each get a table so
 * 2B's job service can query them without parsing one blob. The dashboard event
 * log lives in `events`; logs, diffs and reports themselves stay on disk and
 * only their paths are stored in the run payload.
 */

import type { DatabaseSync } from "node:sqlite";
import type { JjChangeInfo } from "../../JjWorkspaceManager.js";
import type { DashboardLaunch } from "../../dashboard/registry-types.js";
import { STATE_VERSION } from "../../dashboard/state-format.js";
import type { PersistedState } from "../../dashboard/state-format.js";
import {
  isDashboardEvent,
  isGraph,
  isLaunch,
  isOrchestrationHistory,
  isPlan,
  rehydrateDashboardEvent,
} from "./store-events.js";
import { textColumn } from "./store-db.js";
import { isRecord } from "./store-types.js";
import { columnJson, expectStored, readWorkspace } from "./store-sql-rows.js";

const readRuns = (db: DatabaseSync, workspaceId: string) =>
  db
    .prepare("SELECT data FROM runs WHERE workspace_id = ? ORDER BY rowid")
    .all(workspaceId)
    .map((row) => expectStored(columnJson(row, "run"), isRecord, "run"));

const readPlans = (db: DatabaseSync, workspaceId: string) =>
  db
    .prepare(
      "SELECT data FROM orchestration_plans WHERE workspace_id = ? ORDER BY rowid",
    )
    .all(workspaceId)
    .map((row) => expectStored(columnJson(row, "plan"), isPlan, "plan"));

const readHistoryEntries = (db: DatabaseSync, workspaceId: string) =>
  db
    .prepare(
      "SELECT data FROM orchestration_history WHERE workspace_id = ? ORDER BY rowid",
    )
    .all(workspaceId)
    .map((row) =>
      expectStored(
        columnJson(row, "orchestration history"),
        isOrchestrationHistory,
        "orchestration history",
      ),
    );

const readLaunches = (
  db: DatabaseSync,
  workspaceId: string,
): [string, DashboardLaunch][] =>
  db
    .prepare(
      "SELECT id, data FROM launches WHERE workspace_id = ? ORDER BY rowid",
    )
    .all(workspaceId)
    .map((row) => [
      textColumn(row, "id"),
      expectStored(columnJson(row, "launch"), isLaunch, "launch"),
    ]);

const readGraph = (
  db: DatabaseSync,
  workspaceId: string,
): JjChangeInfo[] =>
  db
    .prepare(
      "SELECT data FROM work_graph WHERE workspace_id = ? ORDER BY position",
    )
    .all(workspaceId)
    .map((row) => expectStored(columnJson(row, "graph"), isGraph, "graph"));

const readActiveOrchestrations = (
  db: DatabaseSync,
  workspaceId: string,
): [string, unknown][] =>
  db
    .prepare(
      "SELECT orchestration_id, data FROM active_orchestrations WHERE workspace_id = ? ORDER BY rowid",
    )
    .all(workspaceId)
    .map((row) => [
      textColumn(row, "orchestration_id"),
      columnJson(row, "active orchestration"),
    ]);

const readHistory = (db: DatabaseSync, workspaceId: string) =>
  db
    .prepare(
      "SELECT data FROM events WHERE workspace_id = ? AND channel = 'dashboard' ORDER BY id",
    )
    .all(workspaceId)
    .map((row) =>
      rehydrateDashboardEvent(
        expectStored(columnJson(row, "event"), isDashboardEvent, "event"),
      ),
    );

/** Read a workspace's whole dashboard state from its tables. */
export const loadPersistedState = (
  db: DatabaseSync,
  workspaceId: string,
): PersistedState => {
  const workspace = readWorkspace(db, workspaceId);
  return {
    version: STATE_VERSION,
    generation: workspace?.generation ?? 0,
    writer: workspace?.writer ?? "",
    runs: readRuns(db, workspaceId),
    plans: readPlans(db, workspaceId),
    launches: readLaunches(db, workspaceId),
    orchestrationHistory: readHistoryEntries(db, workspaceId),
    history: readHistory(db, workspaceId),
    graph: readGraph(db, workspaceId),
    activeOrchestrations: readActiveOrchestrations(db, workspaceId),
  };
};

/** Read the import-once markers for a workspace. */
export const readImports = (
  db: DatabaseSync,
  workspaceId: string,
): Record<string, string> => {
  const imports: Record<string, string> = {};
  const rows = db
    .prepare(
      "SELECT marker, imported_at FROM store_imports WHERE workspace_id = ?",
    )
    .all(workspaceId);
  for (const row of rows) {
    imports[textColumn(row, "marker")] = textColumn(row, "imported_at");
  }
  return imports;
};
