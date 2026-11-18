---
"@ai-hero/sandcastle": minor
---

Fix triggering orchestrations from the dashboard: planner output now retries on invalid JSON, the selected workspace's events reach its own SSE stream, dynamic workspaces detect their VCS, and launch failures surface on the failed chip and in run detail. PR-Agent reviews now merge `.sandcastle/.env` (aliasing `OPENCODE_API_KEY` to `OPENAI__KEY`/`OPENAI_API_KEY`) and the dashboard preflights `pr-agent doctor` before starting. `createLoggingBridge` now requires `RunMeta`; standalone runs use `createStandaloneBridge`.