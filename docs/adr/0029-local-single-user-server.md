# A local single-user server owns dashboard state

## Context

Before this change every `kiln orchestrate` process started its own embedded
dashboard, and each one wrote `.sandcastle/dashboard-state.json` for the
project. Two concurrent runs overwrote each other's state last-writer-wins,
and closing the terminal discarded the process that owned the view. Phase 0
guarded the file with a lock and a generation check, but there was still no
single owner of the state or the UI.

The target is a developer on one machine, running one project at a time. It is
not a hosted product, a multi-user service or a remote runner.

## Decision

**One local server owns the state and the UI.** `kiln serve` starts it in the
foreground: it opens the workspace store (importing the legacy dashboard state
once), serves the existing dashboard UI, API and SSE stream, and answers
`GET /api/health` with its pid, version, start generation and workspaces.

**A discovery file and a process lock make ownership singular.** The server
writes `$XDG_CONFIG_HOME/kiln/server.json` (owner-only) and holds a
process-level lock under the store directory. A second process reuses the live
server instead of starting one; a stale discovery entry or lock is taken over.
The lock heartbeat is refreshed, and a server that can no longer prove
ownership stops serving rather than reading a store that may have moved.

**Clients talk to it over localhost, authenticated by a bearer token.** The
CLI publishes plans, runs, lifecycle events and agent events to
`POST /api/ingest/*`, and the server folds them into the dashboard state it
owns and broadcasts the existing SSE events. The token is the one in the
discovery entry; a missing or foreign token is rejected. The browser continues
to use the existing same-origin routes.

**The orchestration still runs in the CLI in this phase.** The server owns
state, not execution: `startServer` and `createRemoteDashboard` are the seam
the CLI uses, and the remote client deliberately refuses `trackRun`. Moving
run ownership to the server (jobs, leases, a deterministic supervisor) is the
next phase.

**`--local` / `KILN_LOCAL=1` keeps the embedded path.** Tests, CI and nested
sandboxes still need a dashboard that does not start a server or touch the
user's discovery file.

**Hosted and multi-user are out of scope.** No remote bind, auth tenancy,
remote runners, Postgres or billing. The server binds to localhost only.

## Consequences

- One process writes each workspace's dashboard state, so concurrent runs no
  longer clobber it; the UI reads one server's view.
- The CLI can exit or the terminal close without taking the owner down, once
  the server is started separately with `kiln serve`.
- A long-lived process holds the bearer token, so the discovery file stays
  owner-only and the server stays on localhost.
- The remote client keeps a local mirror of runs and plans so the in-process
  orchestration can read what it published; the mirror and the server apply an
  event through one shared module.
- Phase 1 persists to the workspace's dashboard state file. The SQLite store
  becomes the source of truth for jobs and runs when the server owns execution.
