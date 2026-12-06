---
"@ai-hero/sandcastle": minor
---

Supervise failed deliverables instead of leaving the worker to fail blindly.

When a deliverable does not complete, Kiln reads its task, state and log, asks a
stronger model on the run's provider what happened, and writes a case under
`.sandcastle/incidents/`. The case names the class of failure and quotes the
evidence; when the work can be finished, the resume instructions are written
onto the failed run's checkpoint, so a retry receives "What happened on the last
attempt" — the section a retried implementer used to get empty.

A high-confidence deliverable failure is retried once automatically, in the same
workspace. A harness or environment failure — or any verdict that recommends standing
down — stops the orchestration with the case named, instead of retrying work
that cannot succeed. The supervisor runs inside
the task's own sandbox with a five-minute bound and never edits the repository.
Pass `--no-supervisor` to turn it off, or `--supervisor-model` to pick the model;
the default is a different family from the worker on the same provider.
