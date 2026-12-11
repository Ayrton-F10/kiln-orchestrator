# A deterministic supervisor owns job time, retries and cleanup

## Context

Phase 2B moved orchestration execution to the local Kiln server: the CLI submits
a job, the server starts one worker process group, and a lease keeps one job per
workspace. The server recorded attempts and incidents but did not bound a run,
retry a transient failure, or clean up a lease whose worker stopped reporting.
A wedged phase could keep a workspace forever, and a daemon crash could leave a
detached worker writing into a workspace the new daemon had already freed.

The target remains one developer on one machine. There is no remote runner and
no hosted queue; retries must be predictable and must never be decided by a
model.

## Decision

**The job state machine is durable and explicit.**
`queued → leased → running → succeeded | failed | cancelled`, plus `retry_wait`
for a scheduled retry and `dead_letter` for a job a person must look at. The
lease row is the workspace claim; the job row is the timeline. Every transition
is written to SQLite and published on the job channel.

**Every job has a wall-clock bound.** The server starts a timer when it starts
the worker. When the bound passes, it writes `job_timeout`, sends `SIGTERM` to
the worker's process group so the orchestration can unwind its sandboxes, and
sends `SIGKILL` after the grace period. The worker's exit then settles the job,
so a wedged phase cannot hold the workspace indefinitely. Phase-level idle and
completion timeouts remain inside `run`; the supervisor adds the outer bound.

**Retries are deterministic.** A non-zero worker exit and a timeout are
transient: the job moves to `retry_wait`, a `job_retry_scheduled` event records
the delay, and a timer launches the next attempt after exponential backoff with
jitter. The attempt budget is stored on the job (`max_attempts`, default three).
When the budget is spent the job is dead-lettered and an incident is recorded
for a person. An abort is permanent. A lost lease is not retried: another daemon
owns the workspace, and retrying would run the same work twice. The LLM failure
analyst still only diagnoses a failed deliverable; it never chooses a retry.

**A retry reuses the job, not a new one.** It keeps the job id, orchestration id
and payload, adds an attempt, and lets the orchestration reuse the worktrees it
already created. `rerun` is the separate action that submits a new job.

**Recovery and the reaper reconcile the store with the machine.** On start, a
lease left by a previous daemon is interrupted: its worker group is signalled
(only after checking the group's command line names this CLI and job), the
attempt is closed as interrupted, and the job is dead-lettered rather than
silently repeated. A periodic reaper does the same for a lease that expires
while the daemon runs, and dead-letters an open job with no live worker, pending
retry or live lease. Worktrees are intentionally left on disk, as the branch
strategy requires; the worker's process group carries the sandbox teardown.

**Health and metrics report the supervisor's view.** `GET /api/health` includes
job counts by state, active workers, pending retries and the live lease.
`GET /api/metrics` returns the same counts behind the bearer token. The
dashboard reads one job's attempts and incidents through a read-only,
same-origin route keyed by the orchestration id, so the run detail can show them
without handing the browser the bearer token.

**The CLI grows a jobs surface.** `kiln jobs list` and `watch` read the server;
`abort`, `rerun` and `retry` control it. `kiln orchestrate` keeps submitting and
following by default, and `--local` / `KILN_LOCAL=1` keeps the embedded path for
tests, CI and nested sandboxes.

## Consequences

- A stuck phase is bounded and killed; the job either retries or dead-letters.
- A daemon restart leaves no orphaned worker and no duplicate run: the job is
  dead-lettered with an incident, and `kiln jobs retry` is the deliberate next
  step.
- Retry timing is predictable enough to test: the base delay, cap and attempt
  budget are service options.
- A container started by a worker that ignores `SIGTERM` can outlive the
  `SIGKILL` of its CLI process; the sandbox's own teardown handles the normal
  path, and a future reaper can sweep labelled containers if this proves
  common.
- The dashboard stays a reader of jobs. Mutations remain on the token API, so a
  browser page cannot abort a job it did not open.
