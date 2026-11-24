# Orchestration

An [orchestration](./glossary.md#orchestration) turns one Markdown document into a dependency graph of deliverables and runs each one through an implement → review → fix loop, in parallel where the graph allows.

```bash
kiln orchestrate plan.md --agents 2
```

## Planning

A planner [agent](./glossary.md#agent) reads the document inside a [sandbox](./glossary.md#sandbox) and emits a set of [tasks](./glossary.md#task), each with a branch, acceptance criteria and dependencies. Sandcastle places them in waves: every task in a wave can run at once, and later waves wait for earlier ones.

The planner never enumerates phases. Phases are structural — planner, implementer, reviewer, fixer, re-reviewer and merger — so a deliverable that never started still appears in the dashboard, marked as queued.

## Worktrees and branches

Each task gets its own [worktree](./glossary.md#worktree) on the [host](./glossary.md#host), checked out on a separate [branch](./glossary.md#branch-branch-strategy). The implementer works there, so parallel tasks cannot overwrite each other.

## Review

The reviewer runs PR-Agent on the [host](./glossary.md#host) against the task's diff. Install it once with `uv tool install --python 3.13 pr-agent`; set `PR_AGENT_BIN` to use another binary, or pass `--review-agent builtin` for the legacy in-sandbox reviewer. PR-Agent reads credentials from the project's `.sandcastle/.env`, falling back to the dashboard process's own `.sandcastle/.env`, and `OPENCODE_API_KEY` is aliased to the names PR-Agent expects. It writes `review.md` and `review.json` under `.sandcastle/reviews/<orchestration-id>/`, and any finding blocks the deliverable. The findings become feedback in the fixer's [prompt](./glossary.md#prompt); a second review then decides whether the task is finished.

## Integration

Once every deliverable that can proceed is done, the merger agent integrates the completed branches. Deliverables whose dependencies failed are skipped rather than merged.

## Watching it run

The dashboard shows each orchestration in Run history. Search by title or filter by status, then select a phase to see when it started, how long it ran, and its activity. Use the activity filter to inspect tool calls or raw output. Review reports open with their associated review phase. Full transcripts are written to [run logs](./glossary.md#run-log).

Flags win over settings written by [init](./glossary.md#init) to the [config directory](./glossary.md#config-directory).

## Starting from the dashboard

`kiln dashboard` serves the same runs in a browser. The `+ New orchestration` button opens a form that posts to `/api/orchestrate`; pick the review engine there (PR-Agent by default, or the built-in reviewer) and watch the phase chips update live. PR-Agent must be installed and its model reachable — `kiln` runs `pr-agent doctor` and surfaces the result before starting.

Adding or launching a workspace with no [config directory](./glossary.md#config-directory) runs [init](./glossary.md#init) for you before the run starts, and a folder with no repository becomes a colocated Jujutsu repo. The terminal command is stricter: `kiln orchestrate` refuses to start until the project is initialized.

A launch that fails before its phases start, for example because the project has no commit yet, marks the planner chip red and shows the error in run detail. The planner retries twice when its [structured output](./glossary.md#structured-output) is unusable, each attempt in a fresh session.

## Related terms

- [Task](./glossary.md#task)
- [Worktree](./glossary.md#worktree)
- [Agent](./glossary.md#agent)
