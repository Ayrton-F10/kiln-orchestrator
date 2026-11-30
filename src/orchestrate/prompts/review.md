# REVIEW

Review deliverable {{TASK_KEY}}: {{TASK_TITLE}} in this same workspace. The branch is {{BRANCH}} and the repository uses {{VCS}}.

## Acceptance criteria

{{ACCEPTANCE}}

Check that every criterion is met. Inspect the changes against the surrounding code, look for missing edge cases, unsafe assumptions and regressions, and confirm that relevant checks or tests were exercised. Do not rewrite unrelated code and do not change the deliverable's intent.

You are reporting a verdict, not editing files. If anything required by the acceptance criteria is missing or incorrect, request changes with a short, actionable list; otherwise approve it.

Finish with a single `<review>` block containing JSON:

<review>
{"approved":true,"comments":""}
</review>

Set `approved` to `false` and list the required changes in `comments` when the criteria are not met. Always emit the `<review>` block.
