---
"@ai-hero/sandcastle": minor
---

Add a local Kiln server bootstrap. `startServer` (from `@ai-hero/sandcastle/kiln/server/bootstrap`) starts the one server for a workspace: it reuses the live server the discovery file points at, otherwise binds an ephemeral port and takes the store's process-level lock before opening the workspace store (running the one-shot legacy import) and serving the existing dashboard UI/API/SSE plus a new `GET /api/health` that reports pid, version, generation and workspaces. It registers itself in the discovery file and refreshes the lock heartbeat. A stale discovery entry or stale lock is taken over while a live one is reused, two starts for one store resolve to a single owner, and a corrupt store is quarantined and surfaced through the dashboard, never silently replaced.

An owned server that loses its lock to another server stops serving instead of running on, and reports it through the returned handle's `lost` promise. Closing a server is idempotent under concurrent calls, and a close only clears the discovery entry it wrote — the token tells same-process owners apart. The store and the lock file are derived from the one data root resolved at start, so they cannot disagree if the environment changes mid-start.

A caller that pins a fixed port takes the lock before binding, so a live owner already on that port is reused without this process briefly binding its socket. A heartbeat refresh that fails is retried with backoff; if it still cannot prove ownership — an unreadable or unreplaceable lock — the server treats it as a loss and stops, rather than serving a store another server may own.
