---
"@f10-io/kiln-orchestrator": patch
---

List repository files in Jujutsu workspaces so the lint ratchet runs without a `.git` directory. Fail with a clear message when a directory has neither Git nor Jujutsu.
