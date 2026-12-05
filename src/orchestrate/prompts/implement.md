# DELIVERABLE

Key: {{TASK_KEY}}
Title: {{TASK_TITLE}}
Branch: {{BRANCH}}
Repository VCS: {{VCS}}

{{TASK_BODY}}

## Acceptance criteria

{{ACCEPTANCE}}

Work only on this deliverable. Explore the repository, then implement it so every acceptance criterion holds. Add or update tests where the repository has a test convention, and use its type checker and test command when they are available.

If the repository uses Git, make your changes on branch `{{BRANCH}}` and commit them when complete. If it uses Jujutsu, edit files only in this workspace: Sandcastle manages the history and integration, so do not run git or jj commands.

{{FIX_SECTION}}

Run checks in the foreground and wait for them to finish. Do not end your turn with a background process still running: a background job that outlives the turn makes the agent exit as a failure even when the work is done.

When every acceptance criterion is satisfied, finish with `<promise>COMPLETE</promise>`.
