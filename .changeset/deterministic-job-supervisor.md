---
"@ai-hero/sandcastle": minor
---

Supervise orchestration jobs deterministically, and add the `kiln jobs` commands.

The local Kiln server now bounds each job with a wall-clock timeout, retries a transient worker failure or timeout with exponential backoff and jitter up to a stored attempt budget, and dead-letters the job with an incident when the budget is spent. An abort is final. A periodic reaper interrupts expired leases and dead-letters jobs with no live worker or lease; on start, a job left by a previous daemon is dead-lettered rather than silently run twice.

`kiln jobs list` and `kiln jobs watch [id]` read the server, and `kiln jobs abort|rerun|retry <id>` control it. `GET /api/health` now reports job counts, active workers, pending retries and the workspace lease, and `GET /api/metrics` returns the same counts behind the bearer token. The run detail shows the job's attempts and incidents. `--local` / `KILN_LOCAL=1` and `kiln orchestrate` keep their existing behavior.

A job's event stream stays warm while the job is quiet: it writes an SSE comment every 15 seconds, so `kiln jobs watch` and `kiln orchestrate` stay attached through a long phase instead of dropping the follower after five idle minutes.
