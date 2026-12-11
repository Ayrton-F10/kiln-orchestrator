---
"@ai-hero/sandcastle": patch
---

Harden the local job service: a rejected submission no longer leaves a job behind, a repeated idempotency key returns the job it already created, restart recovery stops a worker left running by the previous daemon, a daemon for another workspace is refused before submitting with an actionable message, and a malformed job URL can no longer crash the server. `--local` / `KILN_LOCAL=1` are unchanged.
