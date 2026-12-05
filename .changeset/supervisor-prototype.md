---
"@ai-hero/sandcastle": patch
---

Hand a retried implementer what went wrong last time.

A deliverable's implementer was re-run with an empty guidance section, so it redid the work with no knowledge of the failure that prompted the retry. The reviewer's feedback already reached the fixer, and a failed run's checkpoint already carried `feedback`; the implementer now reads it too and receives it as "What happened on the last attempt".

This is also the action the experimental supervisor in `scripts/supervise/` uses: it reads a failed deliverable's task, state and log, writes a case, and its resume instructions ride that checkpoint into the next attempt.
