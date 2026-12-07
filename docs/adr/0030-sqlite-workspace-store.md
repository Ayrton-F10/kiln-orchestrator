# SQLite is the workspace store

## Context

Phase 1 (ADR 0029) gave one local server ownership of dashboard state. Its
store was a per-workspace event log plus an atomic JSON snapshot, read and
replayed on every start. That was enough for the dashboard, but Phase 2 moves
run ownership into the same process: jobs, leases, attempts, incidents and
retries need rows that can be queried, filtered and updated in a transaction,
not a log that must be replayed in full.

The store is still local and single-user. There is no server to operate, no
Postgres to connect to, and no second machine to coordinate with.

## Decision

**One SQLite database per workspace is the source of truth.** It lives under
`$XDG_DATA_HOME/kiln/server/workspaces/<id>/store.db`, beside the server's lock
and log. The database runs in WAL mode with `busy_timeout`, and every mutation
that matters for ownership uses `BEGIN IMMEDIATE`.

We use `node:sqlite`, which ships with Node 24/25, rather than a native driver
such as `better-sqlite3`:

- no native build step, so installs stay `npm install` and CI needs no compiler;
- its synchronous API matches the registry's synchronous flush, so a save is a
  transaction rather than a promise chain through the dashboard;
- the project already requires a current Node for other reasons.

`tsup`'s node-protocol handling strips `node:` from bundled imports, so the
module is read with `process.getBuiltinModule("node:sqlite")` at runtime. That
also documents the minimum Node version in one place.

## Schema and migrations

Versioned migrations are append-only and recorded in `schema_migrations`. The
initial schema has the coordination tables Phase 2 builds on — `workspaces`,
`jobs`, `leases`, `runs`, `attempts`, `events`, `incidents` — plus the tables
the dashboard state needs: `orchestration_plans`, `orchestration_history`,
`launches`, `work_graph`, `active_orchestrations` and `store_imports`.

Rows hold metadata and JSON payloads for the nested dashboard values. Logs,
diffs and review reports stay on disk; the store keeps their paths. That keeps
the database small and the artefacts readable with ordinary tools.

## Consequences

- A save clears and rewrites the workspace's state tables in one transaction.
  That matches the registry's snapshot flush and keeps the store a faithful
  copy of the in-memory state. If a future job service writes incrementally,
  it can do so by adding events rather than by changing this contract.
- The legacy `.sandcastle/dashboard-state.json` is imported once, with a
  timestamped backup, and the import marker is stored in `store_imports`. The
  original file is never written again. `activeOrchestrations` is imported too:
  recovery probes the recorded owner, marks a gone owner's orchestration
  aborted, and leaves a live one alone.
- A database that fails to open or its integrity check is moved aside as
  `store.corrupt-<stamp>.db` and reported through the dashboard's state error.
  It is never silently replaced with an empty store.
- The store can be backed up with `VACUUM INTO` to a chosen path, which writes a
  consistent copy even while the server runs.

## Status

Accepted. Phase 2A implements the store; the job service, leases and the
deterministic supervisor build on these tables in 2B–2D.
