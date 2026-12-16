---
"@f10-io/kiln-orchestrator": patch
---

Forget a Jujutsu workspace when a `createSandbox({ vcs: "jj" })` start fails and that call created the workspace. Document that direct `close()` preserves the workspace and how to remove it.
