---
"@ai-hero/sandcastle": patch
---

Give every wave's merger its own dashboard run and integration row.

A plan that runs in waves integrates each wave as it finishes, but every merger published under the same run id. The dashboard kept the first merger's record, so later waves folded their events into a finished run: a deliverable still in review showed "Integration · Completed" from a previous wave, and the merger's timings never advanced past the first wave.

Each wave's merger now has its own run, and a deliverable's integration row comes from the merger that integrated its wave. The orchestration header lists one merger row per wave, so an earlier wave's completed integration no longer reads as the whole orchestration's while a later wave is still running. Older state with one merger for the whole orchestration still reads correctly.

The dashboard also reopens a finished run when the same run id starts again, so a rerun of a phase shows as running rather than folding new events into a completed record.
