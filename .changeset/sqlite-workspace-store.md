---
"@ai-hero/sandcastle": minor
---

Make a SQLite database the workspace store, so the local server owns dashboard state instead of the legacy JSON file.

The dashboard state was a per-workspace event log plus a JSON snapshot, replayed on every start. It is now one SQLite database under `$XDG_DATA_HOME/kiln/server/workspaces/<id>/store.db`: WAL mode, `busy_timeout`, `BEGIN IMMEDIATE` for ownership-critical writes, versioned migrations in `schema_migrations`, and the coordination tables Phase 2 builds on (`workspaces`, `jobs`, `leases`, `runs`, `attempts`, `events`, `incidents`). Logs, diffs and reports stay on disk; the store keeps their paths.

The live registry no longer writes `.sandcastle/dashboard-state.json`. The legacy file is imported once, with a timestamped backup, and its orchestration owners are carried across so recovery can tell a stopped owner from a live one. A database that cannot be read is preserved as `store.corrupt-<stamp>.db` and reported in the dashboard, never replaced with an empty store. `VACUUM INTO` provides a consistent backup while the server runs. The choice of `node:sqlite` is recorded in ADR 0030.
