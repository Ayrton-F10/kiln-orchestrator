---
"@ai-hero/sandcastle": minor
---

Fix triggering orchestrations from the dashboard. The planner retries twice in a fresh session when its structured output is unusable, and tagged output is now read from the last closing tag so prose that mentions the tag cannot swallow the payload. The selected workspace's events reach its own SSE stream, dynamic workspaces detect their VCS, and launch failures surface as a failed planner chip with the error in run detail. PR-Agent reviews merge `.sandcastle/.env` (falling back to the dashboard's own, and aliasing `OPENCODE_API_KEY` to `OPENAI__KEY`/`OPENAI_API_KEY`), report missing review JSON instead of a bare exit, and the dashboard preflights `pr-agent doctor` before starting. `createLoggingBridge` now requires `RunMeta`; standalone runs use `createStandaloneBridge`.
