---
"@ai-hero/sandcastle": patch
---

Keep an agent's work when it signals completion and then exits non-zero.

An agent that finished its work and emitted the completion signal was still recorded as failed when the agent CLI exited non-zero afterwards — a failed tool command at the end of its turn, say — and the finished work was discarded with the failed deliverable. The completion signal now wins over the exit code: the exit code is reported, and the work is kept.

A failed deliverable also names the workspace its work was kept in, so it can be recovered without hunting for it.

A genuine failure now names the exit code and the error the agent actually reported, on stderr or in an error event in its stream. It no longer quotes the agent's final summary as the reason: that summary describes the work, not the failure, and pointing at it sent readers to the change under review instead of the exit code. Agents that reported their errors as ordinary result events (Codex) now report them as errors, so those keep their diagnostic.
