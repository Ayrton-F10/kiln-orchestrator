/**
 * The workspace row of the SQLite store: its metadata and the JSON helpers the
 * table readers share.
 */

import type { DatabaseSync } from "node:sqlite";
import { integerColumn, nowIso, textColumn } from "./store-db.js";

/** The metadata written beside a persisted state. */
export interface WorkspaceRow {
  readonly generation: number;
  readonly writer: string;
  readonly updatedAt: string;
  readonly stateError: string | undefined;
  readonly stateReadOnly: boolean;
}

/** A stored JSON value that does not need to be a whole document. */
const readJson = (text: string, field: string): unknown => {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(
      `The stored ${field} could not be read: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error },
    );
  }
};

/** The JSON in a row's `data` column. */
export const columnJson = (
  row: Record<string, unknown>,
  field: string,
): unknown => readJson(textColumn(row, "data"), field);

/** Narrow a stored value with a guard, or fail with the field's name. */
export const expectStored = <T>(
  value: unknown,
  guard: (candidate: unknown) => candidate is T,
  field: string,
): T => {
  if (!guard(value)) {
    throw new Error(`The stored ${field} is malformed.`);
  }
  return value;
};

/** Read the workspace row, or undefined when the store has never been written. */
export const readWorkspace = (
  db: DatabaseSync,
  workspaceId: string,
): WorkspaceRow | undefined => {
  const row = db
    .prepare("SELECT * FROM workspaces WHERE workspace_id = ?")
    .get(workspaceId);
  if (row === undefined) {
    return undefined;
  }
  return {
    generation: integerColumn(row, "generation"),
    writer: textColumn(row, "writer"),
    updatedAt: textColumn(row, "updated_at"),
    stateError:
      typeof row["state_error"] === "string" ? row["state_error"] : undefined,
    stateReadOnly: integerColumn(row, "state_read_only") === 1,
  };
};

/** The revision a writer compares to detect another writer's state. */
export const readRevision = (
  db: DatabaseSync,
  workspaceId: string,
): string | undefined => {
  const workspace = readWorkspace(db, workspaceId);
  if (workspace === undefined || workspace.generation <= 0) {
    return undefined;
  }
  return String(workspace.generation);
};

/**
 * Make sure the workspace row exists. Rows in every other table reference it
 * by foreign key, and a fresh store records nothing until its first write, so
 * writers that only touch a child table (an import marker, a job) must create
 * the parent row first.
 */
export const ensureWorkspaceRow = (
  db: DatabaseSync,
  workspaceId: string,
  path?: string,
): void => {
  const existing = db
    .prepare("SELECT 1 AS present FROM workspaces WHERE workspace_id = ?")
    .get(workspaceId);
  if (existing !== undefined) {
    return;
  }
  db.prepare(
    `INSERT INTO workspaces
       (workspace_id, path, generation, writer, updated_at)
     VALUES (?, ?, 0, '', ?)`,
  ).run(workspaceId, path ?? null, nowIso());
};
