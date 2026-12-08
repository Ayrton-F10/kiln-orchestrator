---
"@ai-hero/sandcastle": minor
---

Run orchestrations as jobs owned by the local Kiln server, so a run survives the CLI that started it.

`kiln orchestrate` now submits a job to the local server instead of running the orchestration in the CLI process: the CLI follows the job's events over SSE and exits with the job's outcome, while closing the terminal leaves the run going. `--local` (or `KILN_LOCAL=1`) keeps the embedded in-process path for tests, CI and nested sandboxes.

The server runs one worker process group per job and holds a lease for the workspace, refreshed by a heartbeat; a second orchestration in the same workspace is refused, and aborting signals the whole group so the sandbox dies with the worker. A daemon restart settles the interrupted job and releases its lease instead of leaving it looking active. The job API is `POST /api/jobs`, `GET /api/jobs`, `GET /api/jobs/:id`, `GET /api/jobs/:id/events`, and `POST /api/jobs/:id/abort`, `rerun` and `retry`, behind the same bearer token as the ingest routes.

Jobs, leases, attempts and incidents are rows in the workspace's SQLite store, so `kiln jobs work --id <job>` (started by the server) can reconnect and publish to the same dashboard after the CLI is gone.
