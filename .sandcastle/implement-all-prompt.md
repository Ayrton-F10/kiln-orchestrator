# Implement the kiln jj/parallel-planner roadmap

You are implementing GitHub issues #2–#9 for `Ayrton-F10/kiln-orchestrator` (parent #1).
Work in dependency order and keep Git as the default VCS throughout.

## Issues to implement (in order)

1. **#2** Review/land opt-in jj workspaces + dashboard (PR #10).
   Merge the WIP branch, apply the local dashboard/jj follow-ups, run format/typecheck/lint/tests, and add the minor changeset.

2. **#3** Add long-lived jj workspaces to `createSandbox()`.
   - Add an opt-in `vcs: "jj" | "git"` (default `"git"`) option to `CreateSandboxOptions`.
   - Reuse `JjSandboxFactory`/`JjWorkspaceManager` so one workspace hosts implementer + reviewer before integration.
   - Snapshot after each `run()`, expose host-generated changes/diff, integrate explicitly on the host.
   - Closing before integration preserves the workspace; failed/conflicted integration leaves recoverable changes and does not report success.
   - Reject isolated sandbox providers until they have a jj sync path.
   - Add public-API tests for lifecycle, failure, and concurrent workspaces.

3. **#4** Make `parallel-planner` and `parallel-planner-with-review` Git/jj-selectable from one typed setting, defaulting to Git.
   - jj workers use host-managed workspaces; plain planner integrates through `run()`; review variant uses the long-lived jj sandbox.
   - At most two eligible local workers run concurrently; dependencies gate later waves.
   - Neither jj path asks an agent to run Git or jj.

4. **#5** Make planner, implementer, reviewer, and merger agent providers configurable in both templates.
   - Keep Claude defaults.
   - Documented trial config: Codex CLI (existing ChatGPT login) for planning + review; Pi with local `bonsai2-27b` for implementation.
   - Copy Codex auth only into a temporary bwrap home outside the repo, unavailable during Bonsai work, cleaned up.
   - Captured Codex planning session must be resumable.

5. **#6** Add `plan --issues <ids>` to both planners.
   - Fetch selected GitHub parent issues on the host; ask Codex to draft small, testable, parallelizable child tasks with dependencies.
   - Save a validated local plan file: parent IDs, task keys, titles, bodies, acceptance criteria, dependencies, repo identity, VCS choice.
   - Reject duplicate keys, unknown dependencies, cycles, and issues outside selected parents.
   - Planning makes no GitHub writes and starts no workers.
   - With no explicit issue list, keep the existing ready-issue path.

6. **#7** Add `apply <plan-file>` as the explicit approval boundary.
   - Revalidate the plan and repo identity before writing.
   - Create native GitHub sub-issues under each parent using body files and stable task markers.
   - On retry after partial failure, reuse existing matching sub-issues (no duplicates).
   - Record dependencies; schedule only ready tasks; at most two workers at once.
   - Failed tasks stay open and block dependents.

7. **#8** Make prompts, review, integration, and issue closure VCS-aware.
   - Git agents keep current commit/branch/merge instructions.
   - jj agents only edit files; host jj supplies history and reviewer diffs; Sandcastle integrates changes.
   - A child issue closes only after integration + project checks pass without conflict; parents stay open.
   - Failures preserve changes for inspection and never close the affected issue.

8. **#9** Verify, document, and trial the complete workflow.
   - Public-API tests for default Git behavior, both jj planners, parallel work, review, conflicts, task creation retry, and issue closure.
   - Run `npm run typecheck`, lint, `npm test`, and the isolated-world verify skill for Codex × bwrap and Pi × bwrap.
   - Update user guide and add a minor changeset for the new planner capability.
   - Demonstrate `plan` on selected project issue IDs, review the draft, then run `apply` and record results.

## Reviewer requirement

Use **PR-Agent** as the PR reviewer for all pull requests created during this work:

- Set `REVIEW_PROVIDERS=pr-agent` (or `REVIEW_PROVIDER=pr-agent`).
- Ensure `pr-agent` is installed and on `PATH` (`PR_AGENT_BIN` if needed).
- Do not use the native Sandcastle reviewer for PR review; PR-Agent posts the review comments.
- Keep the Sandcastle native reviewer only for in-sandbox code review if a template explicitly requires it.

## Execution rules

- Work on a feature branch per issue: `sandcastle/issue-<number>`.
- Never let an agent run `git`/`jj` in the jj path; host Sandcastle owns VCS.
- At most two eligible local workers run concurrently.
- Dependencies gate later waves.
- Each implementation must include tests and a changeset where user-facing.
- After each issue: run `npm run typecheck`, lint, and `npm test` before merging.
- For #9, run the `verify` skill for Codex × bwrap and Pi × bwrap and record results.

## Completion signal

When all issues above are implemented, tested, documented, and verified, output:

<promise>COMPLETE</promise>
" path=".sandcastle/implement-all-prompt.md
