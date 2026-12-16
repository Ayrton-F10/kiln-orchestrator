/**
 * Low-level SQLite access for the workspace store.
 *
 * `node:sqlite` is used deliberately: it ships with Node 24/25, has no native
 * build step, and its synchronous API matches the registry's synchronous flush.
 * The choice is recorded in the Phase 2 ADR; this comment points there so a
 * reader who wonders why the store is not asynchronous finds the reason.
 */

import { stat } from "node:fs/promises";
import { join } from "node:path";
import { DateTime } from "effect";
import type { DatabaseSync } from "node:sqlite";
import { MIGRATIONS } from "./store-schema.js";

// tsup's node-protocol plugin strips the `node:` prefix from imports, turning
// `node:sqlite` into the non-existent package `sqlite`. Read the built-in at
// runtime instead, so the bundle keeps working. `node:sqlite` needs Node 22.5+,
// and `process.getBuiltinModule` needs Node 20.16+.
const { DatabaseSync: SqliteDatabase } =
  process.getBuiltinModule("node:sqlite");

/** The SQLite database file inside a workspace store directory. */
export const STORE_DATABASE_FILE = "store.db";

/** The database's path inside a store directory. */
export const databasePath = (directory: string): string =>
  join(directory, STORE_DATABASE_FILE);

/** The WAL and shared-memory sidecars SQLite may leave beside the database. */
export const databaseSidecars = (path: string): readonly string[] => [
  `${path}-wal`,
  `${path}-shm`,
];

/** The current time as an ISO string, from Effect's clock rather than `Date`. */
export const nowIso = (): string => DateTime.formatIso(DateTime.unsafeNow());

/** Open a SQLite database and apply the settings the store relies on. */
export const openDatabase = (path: string): DatabaseSync => {
  const db = new SqliteDatabase(path);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = NORMAL");
    db.exec("PRAGMA foreign_keys = ON");
    return db;
  } catch (error) {
    try {
      db.close();
    } catch {
      // Keep the setup failure.
    }
    throw error;
  }
};

/** Read a text column without asserting its runtime shape. */
export const textColumn = (
  row: Record<string, unknown>,
  key: string,
): string => {
  const value = row[key];
  return typeof value === "string" ? value : "";
};

/** Read an integer column without asserting its runtime shape. */
export const integerColumn = (
  row: Record<string, unknown>,
  key: string,
): number => {
  const value = row[key];
  if (typeof value === "number") {
    return value;
  }
  return typeof value === "bigint" ? Number(value) : 0;
};

/** Run `run` in a `BEGIN IMMEDIATE` transaction, rolling back on failure. */
export const inImmediateTransaction = <A>(
  db: DatabaseSync,
  run: () => A,
): A => {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = run();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // The transaction may already have ended; the original error wins.
    }
    throw error;
  }
};

/** Apply every migration the database has not recorded yet. */
export const migrate = (db: DatabaseSync): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `);
  const applied = new Set(
    db
      .prepare("SELECT version FROM schema_migrations")
      .all()
      .map((row) => integerColumn(row, "version")),
  );
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) {
      continue;
    }
    inImmediateTransaction(db, () => {
      db.exec(migration.sql);
      db.prepare(
        "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
      ).run(migration.version, migration.name, nowIso());
    });
  }
};

/**
 * Write a consistent copy of the open database with `VACUUM INTO`. The caller
 * chooses the destination; it must not already exist.
 */
export const backupDatabase = (db: DatabaseSync, destination: string): void => {
  db.prepare("VACUUM INTO ?").run(destination);
};

/** Whether the database file already exists. */
export const databaseExists = async (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false,
  );

/** Whether a database passes SQLite's own integrity check. */
export const isDatabaseHealthy = (db: DatabaseSync): boolean => {
  const rows = db.prepare("PRAGMA integrity_check").all();
  return (
    rows.length === 1 && textColumn(rows[0] ?? {}, "integrity_check") === "ok"
  );
};
