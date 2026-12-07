---
"@ai-hero/sandcastle": minor
---

`kiln serve` starts one local server for the project, and `kiln orchestrate` and `kiln dashboard` discover or start it and drive it as clients. The server owns the dashboard state and UI, answers `GET /api/health`, registers an owner-only discovery file, holds a process-level lock and accepts token-authenticated plan, run, event and block ingest over localhost. The orchestration still runs in the CLI process.

`createRemoteDashboard` (from `@ai-hero/sandcastle/kiln/client/dashboard`) implements the dashboard surface over HTTP and SSE, so a CLI can publish what it runs and read back the runs and plans it created. `--local`, or `KILN_LOCAL=1`, keeps the embedded dashboard for tests, CI and nested sandboxes. Hosted and multi-user use is out of scope.
