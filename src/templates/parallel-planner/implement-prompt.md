# TASK

Fix issue {{TASK_ID}}: {{ISSUE_TITLE}}

Pull in the issue using `{{VIEW_TASK_COMMAND}}`. If it has a parent PRD, pull that in too.

Only work on the issue specified.

If the repository uses Git, work on branch {{BRANCH}}, make commits, and run tests.
If the repository uses Jujutsu, edit files only in this workspace; Sandcastle manages history and integration, so do not run git or jj commands.

# CONTEXT

Here are the last 10 commits:

<recent-commits>

!`git rev-parse --is-inside-work-tree >/dev/null 2>&1 && git log -n 10 --format="%H%n%ad%n%B---" --date=short || echo "(Jujutsu mode: host supplies history; no git log)"`

</recent-commits>

# EXPLORATION

Explore the repo and fill your context window with relevant information that will allow you to complete the task.

Pay extra attention to test files that touch the relevant parts of the code.

# EXECUTION

If applicable, use RGR to complete the task.

1. RED: write one test
2. GREEN: write the implementation to pass that test
3. REPEAT until done
4. REFACTOR the code

# FEEDBACK LOOPS

Before committing, run `npm run typecheck` and `npm run test` to ensure the tests pass.

# COMMIT

If the repository uses Git, make a git commit. The commit message must:

1. Start with `RALPH:` prefix
2. Include task completed + PRD reference
3. Key decisions made
4. Files changed
5. Blockers or notes for next iteration

Keep it concise.

If the repository uses Jujutsu, do not commit; leave changes for host integration.

# THE ISSUE

If the task is not complete, leave a comment on the issue with what was done.

Do not close the issue - this will be done later.

Once complete, output <promise>COMPLETE</promise>.

# FINAL RULES

ONLY WORK ON A SINGLE TASK.
