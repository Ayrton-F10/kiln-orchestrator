/**
 * The workspace store's versioned schema.
 *
 * Migrations are append-only: add a new entry with the next version. The
 * runner records every applied version in `schema_migrations`.
 */

/** One versioned migration. */
export interface Migration {
  /** Monotonic version, applied in ascending order. */
  readonly version: number;
  /** A short human-readable name recorded beside the version. */
  readonly name: string;
  /** The SQL to run, once. */
  readonly sql: string;
}

/**
 * The coordination tables 2B/2C build on, plus the dashboard-state tables that
 * make the store the source of truth. Logs, diffs and reports are kept on disk;
 * only their paths live here.
 */
const INITIAL_SCHEMA = `
CREATE TABLE IF NOT EXISTS workspaces (
  workspace_id TEXT PRIMARY KEY,
  path TEXT,
  generation INTEGER NOT NULL DEFAULT 0,
  writer TEXT NOT NULL DEFAULT '',
  state_error TEXT,
  state_read_only INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  kind TEXT,
  status TEXT NOT NULL,
  idempotency_key TEXT,
  payload TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS jobs_workspace_status
  ON jobs (workspace_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS jobs_idempotency
  ON jobs (workspace_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS leases (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  job_id TEXT,
  owner TEXT NOT NULL,
  token TEXT NOT NULL,
  acquired_at TEXT NOT NULL,
  heartbeat_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS leases_workspace
  ON leases (workspace_id);
CREATE INDEX IF NOT EXISTS leases_expiry
  ON leases (expires_at);

CREATE TABLE IF NOT EXISTS runs (
  workspace_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  job_id TEXT,
  label TEXT NOT NULL,
  status TEXT NOT NULL,
  iteration INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, run_id),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS runs_workspace_status
  ON runs (workspace_id, status);
CREATE INDEX IF NOT EXISTS runs_started
  ON runs (workspace_id, started_at);

CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  error TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS attempts_job
  ON attempts (job_id, attempt);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'dashboard',
  run_id TEXT,
  job_id TEXT,
  type TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  data TEXT NOT NULL,
  FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS events_workspace
  ON events (workspace_id, channel, id);

CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  job_id TEXT,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  detail TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS incidents_workspace
  ON incidents (workspace_id, status);

CREATE TABLE IF NOT EXISTS orchestration_plans (
  workspace_id TEXT NOT NULL,
  orchestration_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (workspace_id, orchestration_id),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS orchestration_history (
  workspace_id TEXT NOT NULL,
  orchestration_id TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL,
  PRIMARY KEY (workspace_id, orchestration_id),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS launches (
  workspace_id TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS work_graph (
  workspace_id TEXT NOT NULL,
  change_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (workspace_id, change_id),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS active_orchestrations (
  workspace_id TEXT NOT NULL,
  orchestration_id TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (workspace_id, orchestration_id),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS store_imports (
  workspace_id TEXT NOT NULL,
  marker TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, marker),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE
);
`;

/** Every migration, in application order. */
export const MIGRATIONS: readonly Migration[] = [
  { version: 1, name: "initial", sql: INITIAL_SCHEMA },
  {
    version: 2,
    name: "job-attempt-budget",
    // The supervisor bounds automatic retries per job. Existing rows get the
    // same default a new job does.
    sql: "ALTER TABLE jobs ADD COLUMN max_attempts INTEGER NOT NULL DEFAULT 3;",
  },
];
