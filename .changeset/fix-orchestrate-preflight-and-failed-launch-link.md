---
"@f10-io/kiln-orchestrator": patch
---

Reject orchestration launches before 202 when the Git repository has no commit, or when the agent, sandbox provider, or model is invalid. Validate choices before a fresh workspace is initialized. Keep a launch failure after 202 linked to its source issue and show a persistent Failed state.
