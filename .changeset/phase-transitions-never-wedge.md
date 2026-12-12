---
"@ai-hero/sandcastle": patch
---

Keep orchestrations moving when a phase's process leaves its output open.

A phase can report finished while a child it started still holds one of the
exec's stdio pipes. Node never emits `close` then, so the orchestration waited
on a pipe that would never reach EOF and sat idle between phases with nothing
running and no error reported (#86).

Sandbox execs now finish when the process exits and give stdio a short drain
window, instead of requiring `close` forever. Native sandbox teardown puts a
deadline on waiting for the sandbox and on its processes, and the no-sandbox
provider kills the process group it abandoned. A workspace that still takes
longer than the orchestration's teardown bound is reported with the phase it
was leaving, and the next phase starts.

A failed phase still keeps its uncommitted work and reports where it is.
