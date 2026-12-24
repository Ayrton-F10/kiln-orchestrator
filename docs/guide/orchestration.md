# Orchestration

An [orchestration](./glossary.md#orchestration) turns one Markdown document into a dependency graph of deliverables and runs each one through an implement → review → fix loop, in parallel where the graph allows.

```bash
kiln orchestrate plan.md --agents 2
```

Pass `--issue owner/repo#123` (or fill the Issue field in the dashboard launch form) to record the issue the orchestration implements. The dashboard's run history shows a link to it on the orchestration's row, resolved through the project's [issue tracker](./glossary.md#issue-tracker) when one is configured.

## Planning

A planner [agent](./glossary.md#agent) reads the document inside a [sandbox](./glossary.md#sandbox) and emits a tree of [tasks](./glossary.md#task). A task is either a deliverable, with a branch, acceptance criteria and dependencies, or a group of smaller tasks. Kiln expands the tree into a flat dependency graph: a dependency on a group waits for every deliverable inside it, and a group's dependencies apply to its contents. It then places the deliverables in waves: every task in a wave can run at once. When a wave finishes, its completed tasks are integrated before the next wave starts, so a task that depends on another begins from code that contains its dependency's changes. A dependency that fails blocks the tasks that need it.

The planner never enumerates phases. Phases are structural — planner, implementer, reviewer, fixer, re-reviewer and merger — so a deliverable that never started still appears in the dashboard, marked as queued.

### Supply one deliverable directly

Use `kiln orchestrate task.json --direct` when the work already has a complete brief.

```json
{
  "key": "email-sender",
  "title": "Correct the email sender name",
  "body": "Update the shared email driver and its tests.",
  "acceptance": ["The outgoing sender name matches the product name."]
}
```

The dashboard tracks implementation, review, and integration as usual. To launch
the same task through `POST /api/orchestrate`, send the object in `task` in place
of `prompt`. The CLI and dashboard check for uncommitted project changes before
starting a new run. New Kiln setup files and generated dashboard data are allowed.

## Worktrees and branches

Each task gets its own [worktree](./glossary.md#worktree) on the [host](./glossary.md#host), checked out on a separate [branch](./glossary.md#branch-branch-strategy). The implementer works there, so parallel tasks cannot overwrite each other.

## Review

The reviewer runs PR-Agent on the [host](./glossary.md#host) against the task's diff. Install it once with `uv tool install --python 3.13 pr-agent`; set `PR_AGENT_BIN` to use another binary, or pass `--review-agent builtin` for the legacy in-sandbox reviewer. PR-Agent reads credentials from the project's `.sandcastle/.env`, falling back to the dashboard process's own `.sandcastle/.env`, and uses `OPENCODE_API_KEY` as a fallback when neither `OPENAI__KEY` nor `OPENAI_API_KEY` is set. When the task branch produces an empty patch, the dashboard shows a skipped review. Otherwise PR-Agent writes `review.md` and `review.json` under `.sandcastle/reviews/<orchestration-id>/`, and any finding blocks the deliverable. The findings become feedback in the fixer's [prompt](./glossary.md#prompt); a second review then decides whether the task is finished.

## Integration

For one approved Jujutsu deliverable built on the current tree, Kiln applies the
reviewed revision and verifies that the integrated tree matches it. Use
`--bookmark work/my-task` on the CLI or set `bookmark` in the dashboard request to
retain that revision under a named bookmark. An existing bookmark on a different
revision or a changed integration base blocks the requested bookmark.

Other runs use the merger agent to integrate completed branches. Deliverables
whose dependencies failed are skipped.

## When a deliverable fails

A failed deliverable used to be a dead end: the worker's turn was over, and a retry was asked to redo the work with no knowledge of what went wrong. Kiln now supervises the failure instead. While the task's sandbox is still open, it reads the task, the run's state and the agent's log, asks a stronger model on the same provider what happened, and writes a case to `.sandcastle/incidents/<fingerprint>.md`. The case quotes the evidence, names the class of failure, and — when the work can be finished — writes resume instructions onto the failed run's checkpoint. Retrying that deliverable then hands the implementer a "What happened on the last attempt" section.

The supervisor separates two kinds of failure. A **deliverable** failure (a failed check, a review that requested changes, an agent that stopped with usable work) is resumed with those instructions: when the verdict is high-confidence, Kiln retries the deliverable once in the same workspace, with the implementer running again; otherwise the case is left for you to retry. A **harness** or **environment** failure (a stalled phase, a sandbox that will not close, a missing credential) stands the orchestration down with the case named, because retrying the same work would only repeat it. So does any verdict the supervisor recommends standing down on, including an ambiguous one it cannot attribute. Running the same case again bumps its occurrence count instead of opening a duplicate, and prior cases are shown to the model, so a known failure is recognised instead of investigated again.

The supervisor runs inside the task's sandbox, in a private temporary directory, with a five-minute bound, and never edits the repository. Pass `--no-supervisor` to turn it off, or `--supervisor-model` to choose the model. Cases are local to the project and safe to delete.

## Route agents through a Cascade gateway

Set a `cascade` block in `.sandcastle/config.json` to send every agent invocation through a Cascade gateway. Gateway mode supports the `opencode` agent and the native sandboxes (`bwrap`, `seatbelt`, and `no-sandbox`). It does not fall back to direct provider configuration when a route is invalid.

```json
{
  "agent": "opencode",
  "sandboxProvider": "bwrap",
  "cascade": {
    "roles": {
      "plan": {
        "profile": "kiln-plan",
        "capabilities": {
          "contextWindow": 1000000,
          "maxOutputTokens": 8192,
          "tools": true,
          "vision": false
        }
      },
      "implement": {
        "profile": "kiln-code",
        "capabilities": {
          "contextWindow": 1000000,
          "maxOutputTokens": 8192,
          "tools": true,
          "vision": false
        }
      },
      "review": {
        "profile": "kiln-review",
        "capabilities": {
          "contextWindow": 1000000,
          "maxOutputTokens": 8192,
          "tools": true,
          "vision": false
        }
      },
      "fix": {
        "profile": "kiln-code",
        "capabilities": {
          "contextWindow": 1000000,
          "maxOutputTokens": 8192,
          "tools": true,
          "vision": false
        }
      },
      "supervisor": {
        "profile": "kiln-plan",
        "capabilities": {
          "contextWindow": 1000000,
          "maxOutputTokens": 8192,
          "tools": true,
          "vision": false
        }
      }
    }
  }
}
```

The five roles are required. Each role sets its Cascade profile and the model capabilities OpenCode uses for that profile. A role can also set `ttlSeconds` (default 1800) and `limits` (`rpm`, `tpm`, and `daily`, default `60`, `120000`, and `5000000`). The `model` setting is ignored in gateway mode.

Put the deployment settings in the host environment, not in `.sandcastle/.env`:

```bash
export KILN_CASCADE_CONTROL_URL=http://127.0.0.1:8080
export KILN_CASCADE_AGENT_URL=http://127.0.0.1:8081/v1
export KILN_CASCADE_PROVISIONING_KEY=...
```

`KILN_CASCADE_CONTROL_URL` points at the Cascade operator listener. `KILN_CASCADE_AGENT_URL` must point at the agent listener with the `/v1` path, such as `http://127.0.0.1:8081/v1`. Kiln rejects an agent URL without `/v1` when the run starts. Enable the agent listener with `server.agent_bind` in the Cascade configuration. A non-loopback URL must use HTTPS. When a local server runs the [job](./glossary.md#job), give these variables to the server process and restart it, because the worker inherits the server environment.

The provisioning key needs the `mint` and `manage_children` capabilities. It does not need the `inference` capability. Its `provisioning` policy must allow every role in the `cascade` block:

```yaml
server:
  agent_bind:
    - 127.0.0.1:8081

gateway_keys:
  - id: sk-gateway-kiln
    hash: [...]
    capabilities: { inference: false, mint: true, manage_children: true }
    provisioning:
      max_child_ttl_seconds: 1800
      max_active_children: 32
      max_child_limits: { rpm: 60, tpm: 120000, daily: 5000000 }
      allowed_profiles: [kiln-plan, kiln-code, kiln-review]
      allowed_providers:
        - { tenant: default, provider: my-provider }
    scope: { kind: profiles, profiles: [kiln-plan, kiln-code, kiln-review] }
    provider_scope:
      kind: providers
      providers:
        - { tenant: default, provider: my-provider }
```

Set `max_child_ttl_seconds` to at least the largest role `ttlSeconds`, and set `max_child_limits` to at least each role `limits` value for `rpm`, `tpm`, and `daily`. Set `max_active_children` to at least the number of agent invocations that can run at the same time. `allowed_profiles` must contain every role `profile`, and `allowed_providers` must contain every provider those profiles can use. If you omit `allowed_profiles` or `allowed_providers`, the parent `scope` or `provider_scope` must allow them instead.

Kiln mints one short-lived run key for each agent invocation. The key is pinned to one profile and session ID, is revoked after the invocation, and expires if the worker cannot revoke it. The generated OpenCode configuration points at the agent listener and contains an environment reference, not the key. Provider credential variables and direct OpenCode configuration variables from `.sandcastle/.env` and the host are removed from gateway sandboxes before commands run. Gateway mode never sends the provisioning key to the sandbox.

`kiln doctor` checks the control listener by minting and revoking a short-lived key. It also reads `/v1/models` from the selected sandbox with a run key.

## Watching it run

Select an orchestration title in **Runs** to see its duration and each deliverable’s implementation, review, and integration outcomes. Deliverables that need attention appear first, with a reason and a link to the relevant phase when available. Each deliverable lists its own phases — the implementer that wrote it, the reviewer that judged it, the fixer that answered the review, and its integration — with the phases still to come greyed out, and the headline says which phase it is in now. The orchestration’s own phases, the planner and the merger, head the list. Select a phase to open its activity. Add tags such as `Epic A` or `Wave 2` from the overview, then use the tag filter to find them. Use **Archive** to move an entry out of the default history. Open **Archived** in the sidebar to find or restore it, then select **Runs** to return to the active list. Unnamed entries use the first deliverable as their title once planning finishes. Search by title or display ID, or select multiple status badges to filter the list. Runs are grouped by status. Open **Filters** to change grouping or filter by status. Select a phase to see when it started, how long it ran, and its activity. Use the activity filter to inspect tool calls or raw output. Review reports open with their associated review phase. Full transcripts are written to [run logs](./glossary.md#run-log).

In a run’s detail view, **Changes** shows its combined diff. Expand a file to see the full patch with line numbers. Kiln updates the diff after each successful [iteration](./glossary.md#iteration) and saves the latest version in history, up to 1 MiB. The diff covers Git commits and Jujutsu snapshots made during the selected run. Older runs may have no saved diff.

Flags win over settings written by [init](./glossary.md#init) to the [config directory](./glossary.md#config-directory).

## Starting from the dashboard

`kiln dashboard` serves the same runs in a browser. The **New run** button beside **Runs** opens a form that posts to `/api/orchestrate`; pick the review engine there (PR-Agent by default, or the built-in reviewer) then select **Run orchestration** to see the submitted parameters and launch status. Watch the phase chips update live in **Runs**. PR-Agent must be installed and its model reachable — `kiln` runs `pr-agent doctor` and surfaces the result before starting.

The **Issues** view beside **Runs** lists the open issues from a GitHub Issues project, read through your host's authenticated `gh` CLI. Issues are grouped by their linked orchestration status — Running, Failed, Not started and Completed — with a count per group. Open **Filters** to search by number, title or label and to narrow by one label, then select **Refresh** to refetch. Each compact one-line row shows the issue number, title, labels, updated date and a sub-issue count when Kiln has recorded sub-issues for it, plus a status chip when an orchestration already references the issue; selecting the chip opens that orchestration. The green play button on a row opens **New orchestration** with the issue's reference, a name derived from its title, and its title, URL and body as the prompt — nothing starts until you select **Run orchestration**. Other issue trackers show a short explanation instead of a list; for GitHub, run `gh auth login` if Kiln says it can't read the issues.

When a planner records sub-issues, the issue row shows a **Publish** action. It lists the drafts — groups and deliverables — and, once confirmed, creates them in the tracker parent-first. The action is one-way: Kiln records each new issue reference on its node and never reads the tracker back, and dependencies stay with Kiln. Published sub-issues are nested under their parent instead of listed again, and a replan keeps the published reference and content. Trackers without a publish adapter don't show the action.

Select **Project settings** in the sidebar to view its folder path and saved launch defaults. **Back to runs** restores your previous view.

Set `projectCode` in `.sandcastle/config.json` to prefix display IDs for orchestrations and standalone runs, such as `AR-42`. Use up to eight letters or numbers, starting with a letter. Kiln uses `RUN` by default and keeps display IDs already issued when the prefix changes.

Adding or launching a workspace with no [config directory](./glossary.md#config-directory) runs [init](./glossary.md#init) for you before the run starts, and a folder with no repository becomes a colocated Jujutsu repo. The terminal command is stricter: `kiln orchestrate` refuses to start until the project is initialized. To remove a workspace, use its remove button and confirm the prompt. Kiln refuses to remove a workspace while an orchestration or run is active and shows the reason. Abort the run first. Removing a workspace closes its dashboard session and keeps its saved history on disk.

A launch is rejected before it starts when the project has uncommitted changes, an invalid [config directory](./glossary.md#config-directory), or an invalid integration bookmark; the form stays open with the reason. A launch that passes those checks but fails after it starts, for example because the planner cannot read the project, marks the planner chip red and shows the error in run detail. The planner retries twice when its [structured output](./glossary.md#structured-output) is unusable, each attempt in a fresh session.

## Opening the dashboard in DeepSeek Harness

Select **Kiln** in the DeepSeek Harness Web sidebar to launch and monitor an orchestration. The native panel and full dashboard share live activity and saved history from the running Kiln process. Follow the [installation and update guide](../install-kiln-in-dsh.md) to set it up from a local checkout.

## Related terms

- [Task](./glossary.md#task)
- [Worktree](./glossary.md#worktree)
- [Agent](./glossary.md#agent)

Select a failed step and click **Rerun step** to resume a dashboard launch with saved settings. Kiln reopens the deliverable workspace for task steps, continues work that the step unblocks, and keeps completed work. Runs recorded before retry settings were saved stay available in history.

If Kiln stops before recording a final result, the dashboard marks the interrupted orchestration or standalone run, and the orchestration's active phases, **Aborted** when it next opens the workspace. Completed steps and logs remain available. After an unexpected stop, the displayed end time is based on the last recorded activity. Close older Kiln dashboard processes before upgrading so the new dashboard can recover unfinished runs recorded by those versions. Two dashboards can share a workspace: each save merges with the newer state instead of replacing it. The workspace store is a SQLite database under `$XDG_DATA_HOME/kiln/server/workspaces/<id>/store.db`; a database that cannot be read is preserved as `store.corrupt-<timestamp>.db` and reported with a warning in the dashboard rather than silently replaced. A legacy `.sandcastle/dashboard-state.json` is imported once, with a timestamped backup, and is never written again.

## The local server

`kiln serve` runs one local server for the project in the foreground and prints its URL. The server owns the dashboard state and UI: it opens the project's SQLite store, imports the legacy dashboard state once, serves the dashboard and its API and SSE stream, and answers `GET /api/health` with its pid, version, start generation, workspace root and workspaces. It registers itself in a discovery file and holds a process-level lock, so a second `kiln` process reuses it instead of starting another; a stale discovery entry or lock is taken over.

By default `kiln orchestrate` hands the run to that server. The CLI submits a [job](./glossary.md#job), follows its events and exits with the job's outcome, so closing the terminal no longer stops the orchestration. The server runs one worker process group per job and holds a lease for the workspace while it runs, so a second orchestration in the same workspace is refused. A server runs jobs only in the workspace it was started for: if a server for another project is live, `kiln orchestrate` stops with that project's path instead of submitting, because multi-workspace job dispatch is not supported yet. Stop that server, or pass `--local` to run in this process. The job API is `POST /api/jobs`, `GET /api/jobs`, `GET /api/jobs/:id`, `GET /api/jobs/:id/events` (an SSE stream that replays from the store, with an `after` cursor), and `POST /api/jobs/:id/abort`, `rerun` and `retry`, all behind the same bearer token. Pass `--local`, or set `KILN_LOCAL=1`, to keep the embedded dashboard and run in-process for tests, CI and nested sandboxes. `kiln dashboard` discovers or starts the server and opens its URL.

The server binds only to localhost, and the ingest endpoints accept a request only with that bearer token. Read the URL and token from `$XDG_CONFIG_HOME/kiln/server.json` (or `~/.config/kiln/server.json`).

### Supervision

The server supervises each job deterministically, without asking a model whether to retry. A job has a wall-clock bound: when a wedged phase passes it, the server signals the worker's process group, and the exit settles the job. A worker that exits non-zero, or a job that hits its bound, is retried with exponential backoff and jitter up to a bounded number of attempts; when the budget is spent the job is **dead-lettered**, with an incident you can read in the run detail. Aborting a job is final and is never retried. If the server restarts while a job runs, the job is dead-lettered rather than silently run twice, because the new process cannot know how far the old run got. A periodic reaper interrupts expired leases and dead-letters jobs with no live worker or lease; at start, recovery reconciles the store with the processes left on disk. The reaper signals the worker's process group, so the sandbox it started is torn down with it.

`kiln jobs list` shows the recent jobs and their state, `kiln jobs watch [id]` follows one job's events and exits with its outcome, and `kiln jobs abort <id>`, `kiln jobs rerun <id>` and `kiln jobs retry <id>` control it. `--local` still runs the orchestration in the CLI process, with the embedded dashboard, for tests, CI and nested sandboxes. `GET /api/health` reports the job counts, the live workers and the workspace lease; `GET /api/metrics` returns the same counts behind the bearer token. The run detail in the dashboard shows the job's attempts and incidents.
