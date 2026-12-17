# @f10-io/kiln-orchestrator

## 0.16.1

### Patch Changes

- 17dd358: Remove a Docker or Podman container when post-start setup fails, and do not register cleanup when the container fails to start.
- 17dd358: Fix Windows and macOS issues in the stacked changes: close the SQLite handle when database setup fails, sanitize run log file names, compare real workspace paths, reap leftover Windows workers, and make tests portable.
- f5efd9b: Show the server message or network error in the dashboard banner when a run abort fails, and restore the abort button state.
- f5efd9b: Sync isolated sandbox work to the host when a run fails or is aborted, and return 404 for an explicit unknown workspace `cwd` on dashboard routes.
- f5efd9b: List every open issue in the dashboard Issues view. Page through the GitHub API instead of stopping at 100 issues.
- f5efd9b: Forget a Jujutsu workspace when a `createSandbox({ vcs: "jj" })` start fails and that call created the workspace. Document that direct `close()` preserves the workspace and how to remove it.
- de3e02a: List repository files in Jujutsu workspaces so the lint ratchet runs without a `.git` directory. Fail with a clear message when a directory has neither Git nor Jujutsu.
- f5efd9b: Reject orchestration launches before 202 when the Git repository has no commit, or when the agent, sandbox provider, or model is invalid. Validate choices before a fresh workspace is initialized. Keep a launch failure after 202 linked to its source issue and show a persistent Failed state.
- f5efd9b: Apply sync-out commit patches one at a time and advance the sync-base ref after each landed commit, so a retry after a conflict does not re-apply earlier patches. Do not abort an existing user `git am` session, and list only the remaining patches in the recovery message.
- 527dd3e: Preserve reused worktrees when setup fails or a shared handle closes.
- 2f082ef: Preserve a worktree and report the error when the uncommitted-changes check fails, instead of force-removing the worktree.
- d9f538e: Mark persisted standalone running runs as aborted when the dashboard restarts, and update a standalone run row when it is aborted.
- 10de4d2: Refuse to remove a workspace while an orchestration or run is active, check the state save, and close the workspace registry. The dashboard now asks for confirmation before removal and shows errors.

## 0.16.0

### Minor Changes

- ff8ab23: Add an **Issues** view to the dashboard. It lists a project's open GitHub Issues through the host's authenticated `gh` CLI in a Runs-style grouped list: Running, Failed, Not started and Completed sections with counts, a Filters disclosure for text and label filtering, a refresh button, and compact one-line rows showing the issue number, title, labels, updated date and a status chip when an orchestration already references the issue. A green play button on a row opens the launch form with the issue's reference, a title-derived name, and its title, URL and body as the prompt. Other issue trackers show an explanatory empty state.
- d25fa1a: Group an orchestration's phases by deliverable.

  The dashboard listed the phases of a run first — an _Implementer_ group, a _Reviewer_ group — and named each deliverable inside every one of them, so finding a deliverable's state meant reading across five groups. Each deliverable now lists its own phases: the implementer that wrote it, the reviewer that judged it, the fixer that answered the review, and its integration, with the phases still to come greyed out, and the headline says which phase it is in now. The orchestration's own phases, the planner and the merger, head the list, labelled as the orchestration's.

- 3b98e60: Publish draft sub-issues to the project's issue tracker. An issue row in the Issues view with local drafts now shows a **Publish** action; it lists the groups and deliverables, then `POST /api/work-graph/publish` creates them parent-first and pins each tracker reference to its node. The tracker adapter is injectable, so publishing is not tied to GitHub: the GitHub adapter uses `gh` and native sub-issues where the CLI supports them, and a Linear adapter can plug in the same way. Publishing is explicit and one-way — the tracker is never read back, dependencies stay with Kiln, and a replan keeps the published reference and content. Published sub-issues are nested under their parent instead of listed twice.
- cfd78c0: Format the review report for reading. The panel now opens with a verdict badge
  (approved or changes requested) and score, risk, coverage, effort, tests and
  security chips; findings are grouped by file with their line ranges; coverage
  lists open in a disclosure; and the full PR-Agent report renders in the panel
  instead of opening raw markdown in a new tab.

  The structured `review.json` remains the source of truth; the markdown is shown
  only as the optional full report.

- 3285e2c: Add a durable work graph to the dashboard. `GET /api/work-graph` returns a workspace's issue and sub-issue decomposition with its dependency edges; `PUT /api/work-graph` atomically replaces the nodes against an expected revision and rejects stale writes, cycles, unknown edges and duplicate ids. The graph is saved to `.sandcastle/work-graph.json` with a monotonic revision and a single-writer lock, so a decomposition and its dependencies survive across implementation attempts. The planner emits a tree of groups and deliverables. A group becomes a sub-issue node with no work of its own, and the scheduler expands the tree into a flat dependency graph where a dependency on a group waits for every deliverable inside it. The Issues view shows each issue's sub-issue count.
- cf81235: Supervise orchestration jobs deterministically, and add the `kiln jobs` commands.

  The local Kiln server now bounds each job with a wall-clock timeout, retries a transient worker failure or timeout with exponential backoff and jitter up to a stored attempt budget, and dead-letters the job with an incident when the budget is spent. An abort is final. A periodic reaper interrupts expired leases and dead-letters jobs with no live worker or lease; on start, a job left by a previous daemon is dead-lettered rather than silently run twice.

  `kiln jobs list` and `kiln jobs watch [id]` read the server, and `kiln jobs abort|rerun|retry <id>` control it. `GET /api/health` now reports job counts, active workers, pending retries and the workspace lease, and `GET /api/metrics` returns the same counts behind the bearer token. The run detail shows the job's attempts and incidents. `--local` / `KILN_LOCAL=1` and `kiln orchestrate` keep their existing behavior.

  A job's event stream stays warm while the job is quiet: it writes an SSE comment every 15 seconds, so `kiln jobs watch` and `kiln orchestrate` stay attached through a long phase instead of dropping the follower after five idle minutes.

- 380bcb0: Supervise failed deliverables instead of leaving the worker to fail blindly.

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

- 6ae50c1: Consume the upstream `@ai-hero/sandcastle` package for the execution engine. This repository publishes only `@f10-io/kiln-orchestrator`; it does not publish a Sandcastle package.

  Kiln owns Jujutsu support: workspace creation, metadata mounts, change capture, integration, and Jujutsu sandbox lifecycle stay in Kiln. Git and Jujutsu orchestration still work through the Kiln adapter. The `@f10-io/kiln-orchestrator` package declares the tested upstream `@ai-hero/sandcastle` dependency.

- ea243e5: Run orchestrations as jobs owned by the local Kiln server, so a run survives the CLI that started it.

  `kiln orchestrate` now submits a job to the local server instead of running the orchestration in the CLI process: the CLI follows the job's events over SSE and exits with the job's outcome, while closing the terminal leaves the run going. `--local` (or `KILN_LOCAL=1`) keeps the embedded in-process path for tests, CI and nested sandboxes.

  The server runs one worker process group per job and holds a lease for the workspace, refreshed by a heartbeat; a second orchestration in the same workspace is refused, and aborting signals the whole group so the sandbox dies with the worker. A daemon restart settles the interrupted job and releases its lease instead of leaving it looking active. The job API is `POST /api/jobs`, `GET /api/jobs`, `GET /api/jobs/:id`, `GET /api/jobs/:id/events`, and `POST /api/jobs/:id/abort`, `rerun` and `retry`, behind the same bearer token as the ingest routes.

  Jobs, leases, attempts and incidents are rows in the workspace's SQLite store, so `kiln jobs work --id <job>` (started by the server) can reconnect and publish to the same dashboard after the CLI is gone.

- ee57611: Add the `piProvisioner` sandbox provisioner. It carries the host's pi model catalog — `models.json` — into a sandbox's pi config dir before the agent runs, so pi resolves a `provider/model` id the host knows through a custom provider. A sandbox that already shares the host's catalog is left alone.

  `piProvisioner` is exported from `@f10-io/kiln-orchestrator`, together with the `SandboxProvisioner`, `SandboxProvisionerInput` and `SandboxProvisionerSandbox` types a caller supplies to register a provisioner.

- 3132c6f: Add a `SandboxProvisioner` extension point. `SandcastleExtensions` now accepts `provisioners`, whose `beforeAgentRun` hook receives the sandbox operations, the agent provider, the repository directory inside the sandbox and the sandbox's home directory, and prepares a sandbox before the agent starts in it. A provisioner that throws or rejects never fails the run; its failure is surfaced on the run's display and log so it can be diagnosed instead of reappearing later as a confusing agent error. This is the seam the pi model catalog will move behind.
- 6ae50c1: Publish the package as `@f10-io/kiln-orchestrator`. Install one exact version to run Kiln without the checkout:

  ```sh
  npm install --global @f10-io/kiln-orchestrator@<version>
  ```

  The package name, CLI install specifier, dashboard plugin names and template imports change from `@ai-hero/sandcastle`. The private supervision workspace becomes `@f10-io/kiln-supervision`. The dsh panel ships inside the package at `dist/dsh-panel`, so one release installs the CLI, the library and the DeepSeek Harness plugin.

  The dsh installer now takes `--package <spec>` for a fixed release or `--checkout` for a local build. The launcher no longer installs or builds Kiln by itself, so a development checkout cannot replace the version you run.

- 6cc9780: Carry the host's opencode provider definitions into a sandbox, so an agent inside it can use a model the host reaches through a configured provider.

  A native sandbox gives the agent a private home, so the opencode config that declares a provider — a gateway, a local vLLM — was not there, and the agent failed with `provider.no-route` before it wrote a line. The provider definitions now reach the sandbox's opencode config dir. A credential on disk never travels: a provider's key stays an environment reference, and the sandbox's own environment supplies the value, so only the keys declared in `.sandcastle/.env` reach the sandbox.

- e153016: `kiln serve` starts one local server for the project, and `kiln orchestrate` and `kiln dashboard` discover or start it and drive it as clients. The server owns the dashboard state and UI, answers `GET /api/health`, registers an owner-only discovery file, holds a process-level lock and accepts token-authenticated plan, run, event and block ingest over localhost. The orchestration still runs in the CLI process.

  `createRemoteDashboard` (from `@f10-io/kiln-orchestrator/kiln/client/dashboard`) implements the dashboard surface over HTTP and SSE, so a CLI can publish what it runs and read back the runs and plans it created. `--local`, or `KILN_LOCAL=1`, keeps the embedded dashboard for tests, CI and nested sandboxes. Hosted and multi-user use is out of scope.

- 0bd6e87: Add a local Kiln server bootstrap. `startServer` (from `@f10-io/kiln-orchestrator/kiln/server/bootstrap`) starts the one server for a workspace: it reuses the live server the discovery file points at, otherwise binds an ephemeral port and takes the store's process-level lock before opening the workspace store (running the one-shot legacy import) and serving the existing dashboard UI/API/SSE plus a new `GET /api/health` that reports pid, version, generation and workspaces. It registers itself in the discovery file and refreshes the lock heartbeat. A stale discovery entry or stale lock is taken over while a live one is reused, two starts for one store resolve to a single owner, and a corrupt store is quarantined and surfaced through the dashboard, never silently replaced.

  An owned server that loses its lock to another server stops serving instead of running on, and reports it through the returned handle's `lost` promise. Closing a server is idempotent under concurrent calls, and a close only clears the discovery entry it wrote — the token tells same-process owners apart. The store and the lock file are derived from the one data root resolved at start, so they cannot disagree if the environment changes mid-start.

  A caller that pins a fixed port takes the lock before binding, so a live owner already on that port is reused without this process briefly binding its socket. A heartbeat refresh that fails is retried with backoff; if it still cannot prove ownership — an unreadable or unreplaceable lock — the server treats it as a loss and stops, rather than serving a store another server may own.

- e293684: Add a server discovery file so Kiln clients can find the local server. It lives at `$XDG_CONFIG_HOME/kiln/server.json` (falling back to `~/.config/kiln/server.json`) and records the server's URL, pid, bearer token, generation, start time and version. It is written atomically, so a reader never sees a half-written entry, and it is created owner-only because the token authenticates the server's ingest endpoints.

  Reading the entry health-checks the advertised server against `GET <url>/api/health` and compares the reported pid: a live server is reused, while a stale, unreachable or pid-mismatched entry — or one that cannot be read — is reported so the caller can start a fresh server and replace it.

- 96f1ff5: Make a SQLite database the workspace store, so the local server owns dashboard state instead of the legacy JSON file.

  The dashboard state was a per-workspace event log plus a JSON snapshot, replayed on every start. It is now one SQLite database under `$XDG_DATA_HOME/kiln/server/workspaces/<id>/store.db`: WAL mode, `busy_timeout`, `BEGIN IMMEDIATE` for ownership-critical writes, versioned migrations in `schema_migrations`, and the coordination tables Phase 2 builds on (`workspaces`, `jobs`, `leases`, `runs`, `attempts`, `events`, `incidents`). Logs, diffs and reports stay on disk; the store keeps their paths.

  The live registry no longer writes `.sandcastle/dashboard-state.json`. The legacy file is imported once, with a timestamped backup, and its orchestration owners are carried across so recovery can tell a stopped owner from a live one. A database that cannot be read is preserved as `store.corrupt-<stamp>.db` and reported in the dashboard, never replaced with an empty store. `VACUUM INTO` provides a consistent backup while the server runs. The choice of `node:sqlite` is recorded in ADR 0030.

### Patch Changes

- Keep an agent's work when it signals completion and then exits non-zero.

  An agent that finished its work and emitted the completion signal was still recorded as failed when the agent CLI exited non-zero afterwards — a failed tool command at the end of its turn, say — and the finished work was discarded with the failed deliverable. The completion signal now wins over the exit code: the exit code is reported, and the work is kept.

  A failed deliverable also names the workspace its work was kept in, so it can be recovered without hunting for it.

  A genuine failure now names the exit code and the error the agent actually reported, on stderr or in an error event in its stream. It no longer quotes the agent's final summary as the reason: that summary describes the work, not the failure, and pointing at it sent readers to the change under review instead of the exit code. Agents that reported their errors as ordinary result events (Codex) now report them as errors, so those keep their diagnostic.

- fc0bd99: Validate a dashboard orchestration's workspace before the launch is reported as started. A dirty working copy, an invalid config, or an invalid integration bookmark now keeps the launch form open with the reason instead of failing later as a planner run.
- 6646b94: Harden the dashboard against cross-site requests. Mutating routes reject a request whose `Origin` is not the dashboard, including a browser request that omits `Origin` but is marked `Sec-Fetch-Site: cross-site`. The shared guard derives the scheme from the request so TLS-terminating proxies work, and it rejects untrusted `Host` values so DNS rebinding cannot spoof the dashboard origin.
- 6111f34: Stop the dashboard's GitHub issue publishing from crashing when `gh` exits before reading its stdin. A rejected `--parent`, or any other early exit, closed the pipe while the issue body was still being written; the resulting `EPIPE` was unhandled and took the process down. It is now ignored, matching the host git and sandbox exec paths.
- 37b5e6e: Protect the dashboard state from concurrent writers. A save now takes a
  short-lived lock and merges with any newer state instead of overwriting it.
  A corrupt state file is preserved as
  `.sandcastle/dashboard-state.corrupt-<timestamp>.json` and reported in the
  dashboard instead of being silently replaced. The state file also records a
  generation and writer for diagnostics.
- e28e359: Report a failed pi catalog preparation in `kiln doctor` as a warning finding
  instead of hiding it. A preparation that fails now leaves a "sandbox
  provisioning" warning naming the cause, so a later catalog check is not mistaken
  for the source of a sandbox that was never prepared.
- cf81235: Harden the local job service: a rejected submission no longer leaves a job behind, a repeated idempotency key returns the job it already created, restart recovery stops a worker left running by the previous daemon, a daemon for another workspace is refused before submitting with an actionable message, and a malformed job URL can no longer crash the server. `--local` / `KILN_LOCAL=1` are unchanged.
- 229b0f8: Fix the opencode provider config landing in the sandbox's working directory when its `HOME` is unset.

  The sandbox home probe only fell back to `/home/agent` when `echo $HOME` failed. A sandbox with no `HOME` makes it succeed with an empty line, so the config path became relative and the copy went to the sandbox's working directory instead of its home — the same failure the provider carry exists to prevent. An empty probe now means an unknown home.

- 8447d31: `opencode()` now runs with a private server inside a native sandbox (`bwrap()`, `seatbelt()`) by default, so the documented `opencode(model)` call works there. A native sandbox shares the host's network namespace but not its home, so the host's OpenCode background service kept the managed port while the sandbox could not authenticate to it; the agent exited 1 with a misleading port error. An explicit `standalone` still wins, the host keeps using the shared service, and a managed-service failure in a sandbox now names the sandbox as the cause instead of pointing at a port on the host.
- 5cef7be: OpenCode session capture and resume use the v2 commands, `opencode session export <id>` and `opencode session import <file>`. OpenCode v2 moved both under the `session` subcommand, so the previous names failed every default `run({ agent: opencode(model) })` after the agent had finished its work, with `Unexpected positional argument`, and a resume could not import the captured session. Sandcastle targets the v2 pair rather than probing the CLI version.
- 934ec7d: Integrate each orchestration wave before the next one starts, so a deliverable that depends on another begins from code that contains its dependency's changes. Jujutsu integration now ignores generated dashboard files when it checks the integration base, so it can apply a reviewed revision directly instead of falling back to the merger.
- 3c934ff: Keep orchestrations moving when a phase's process leaves its output open.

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

- 743ccba: Give every wave's merger its own dashboard run and integration row.

  A plan that runs in waves integrates each wave as it finishes, but every merger published under the same run id. The dashboard kept the first merger's record, so later waves folded their events into a finished run: a deliverable still in review showed "Integration · Completed" from a previous wave, and the merger's timings never advanced past the first wave.

  Each wave's merger now has its own run, and a deliverable's integration row comes from the merger that integrated its wave. The orchestration header lists one merger row per wave, so an earlier wave's completed integration no longer reads as the whole orchestration's while a later wave is still running. Older state with one merger for the whole orchestration still reads correctly.

  The dashboard also reopens a finished run when the same run id starts again, so a rerun of a phase shows as running rather than folding new events into a completed record.

## 0.15.0

### Minor Changes

- 41b5fb6: Add `sandcastle orchestrate <task-file.md>`, which plans a task document into parallel deliverables, reviews each one, integrates the finished work, and reports progress in a live dashboard. `init` now writes the selected setup to `.sandcastle/config.json` as the command's defaults.
- 68ef1d4: Add a `kiln dashboard` command that starts the dashboard server on its own and prints the URL to connect to. Useful for inspecting past and in-flight orchestrations, or launching new ones from the browser, without running an agent. The server stays up until Ctrl+C.
- 20be18c: Open the full Kiln dashboard in a local DeepSeek Harness Web profile. Both dashboard views share live activity and history with the same Kiln process.

  Use the checkout installer to add or update the plugin in an existing Web profile.

  Use `dhs-kiln.sh` to build DeepSeek Harness when needed, start both dashboards, and copy the Kiln URL.

  Launch and monitor orchestrations from the native Kiln panel in the DeepSeek Harness Web sidebar.

- 20be18c: Give each dashboard orchestration and standalone run a stable, searchable display ID. Projects can set an optional prefix with `projectCode` in `.sandcastle/config.json`.
- 20be18c: Show the workspace, submitted parameters, and launch status when starting an orchestration from the dashboard.
- 20be18c: Resume failed orchestration steps from the dashboard, preserving completed work and reopening the failed deliverable workspace.
- 20be18c: Add a Changes section to dashboard run details with per-file previews, addition and deletion counts, and expandable diffs. The combined Git or Jujutsu patch updates as iterations complete and stays available in run history.
- 37c0b37: Redesign the Kiln dashboard with a compact workspace toolbar, searchable run history with multi-select status filters and color-tinted, collapsible status groups, and run details showing start time and duration. Agent activity shows messages and tool calls by default with a separate raw-output view. Review reports are available from their own runs.
- 20be18c: Bring the Runs layout to the dashboard with a workspace sidebar, grouped status rows, searchable display IDs, and collapsible agent phases.
- 83fcd94: `kiln init` now defaults to the host's native sandbox provider — `bwrap` on Linux, `seatbelt` on macOS, `docker` elsewhere — instead of Docker. A non-interactive `kiln init` without `--sandbox` no longer fails: it uses the same default. `sandcastle orchestrate` and `kiln doctor` fall back to it when the project says nothing.
- 85d0564: Run a complete single deliverable without a planner through the CLI or dashboard API. Integrate an approved Jujutsu revision directly when it matches the target base and optionally retain the reviewed revision under a named bookmark.
- d342c17: `kiln init` now creates or updates `.sandcastle/`. Re-running it adds missing files and config keys without overwriting your changes, and it accepts an optional target directory. Init records the repository's version control system, creating a colocated Jujutsu repo when the folder has none. The dashboard initializes a workspace on first use, and `kiln orchestrate` fails with a clear message when the project is not initialized.
- 113da9c: Add opt-in host-managed Jujutsu workspaces for concurrent runs and a local streaming dashboard with run controls and live change inspection. Existing Git runs remain the default.
- 4a3bc00: Add `kiln doctor`, a command that diagnoses why an agent works on the host but fails in a sandbox. It checks the project's setup, the credentials it declares, the agent's own model catalog and the sandbox runtime, then starts a real sandbox on the project directory and asks the agent the same question from inside it — so a missing catalog, an undeclared credential and a missing runtime are each named, with the fix. It exits with code 1 when a check fails, so it can gate a pipeline.
- 68ef1d4: Fix triggering orchestrations from the dashboard. The planner retries twice in a fresh session when its structured output is unusable, and tagged output is now read from the last closing tag so prose that mentions the tag cannot swallow the payload. The selected workspace's events reach its own SSE stream, dynamic workspaces detect their VCS, and launch failures surface as a failed planner chip with the error in run detail. PR-Agent reviews merge `.sandcastle/.env` (falling back to the dashboard's own, and aliasing `OPENCODE_API_KEY` to `OPENAI__KEY`/`OPENAI_API_KEY`), report missing review JSON instead of a bare exit, and the dashboard preflights `pr-agent doctor` before starting. `createLoggingBridge` now requires `RunMeta`; standalone runs use `createStandaloneBridge`.
- 20be18c: `sandcastle init` can now scaffold Linear as the issue tracker (`--issue-tracker linear`). The generated prompts list issues carrying a ready label (default `ready-for-agent`, override with `LINEAR_READY_LABEL`), view one by its identifier (e.g. `FAO-123`), and close it by leaving a comment and moving it to the team's completed state. Linear is reached through its official GraphQL API with `curl` and `jq`, both already present in every agent image, so there is no extra CLI to install. Declare `LINEAR_API_KEY` in `.sandcastle/.env`.
- 41b5fb6: Replace the local dashboard UI with a modern TypeScript app built with Vite and vanilla Web Components. It adds light and dark themes, a parallel-runs swimlane, live regions and reduced-motion support, inline loading/error/empty states, and a pluggable issue tracker (GitHub MVP) so runs can link to their source issue via the new `issueRef` option.
- 4c618d7: Link an orchestration to the issue it implements. Pass `--issue owner/repo#123` on the CLI, or fill the new Issue field in the dashboard launch form. The orchestration row shows a link to the issue, resolved through the project's configured issue tracker.
- 20be18c: Open an orchestration overview from its title in Run history. The overview shows elapsed time and recorded deliverable outcomes, with failed and blocked work first and links to the relevant logs and review reports.
- 20be18c: Add custom tags to orchestrations and filter run history by tag independently of run status. Archive and restore orchestrations from their overview, with separate History and Archived views and a tag picker that matches the dashboard theme. Tags and archive state are saved per workspace.
- 6d4f68c: Share the host's package caches with the sandbox, so an install inside it reuses the packages you already downloaded instead of fetching them again. `.sandcastle/config.json` gains `packageCaches`: `true` detects the caches from the project's manifests, a list of host paths names them, and `false` shares none. `bwrap()`, `seatbelt()`, `docker()` and `podman()` take the same option, and the provider's option wins over the config file. A shared cache is host state the agent can read and write.
- 46345ec: Give the image-based sandboxes the same package caches as the native ones: `docker()` and `podman()` take a `packageCaches` option, and the host's caches are mounted read-write at the container home, where the tool looks for them. The scaffolded image now installs the toolchains your project's manifests name — Node, Python, Rust, Go — and pre-bakes the dependencies they pin, so an install inside the container reuses what the image already downloaded.
- 165ee55: Make `parallel-planner` and `parallel-planner-with-review` selectable between Git and Jujutsu from one typed setting, with configurable planner, implementer, reviewer, and merger providers, plus `plan --issues` and `apply` commands for drafting and creating dependent child tasks.
- 68ef1d4: Show orchestrations in the dashboard as phase chips. Each orchestration is one row with a chip for every structural phase — planner, implementer, reviewer, fixer, re-reviewer and merger — and one row per deliverable, so queued, running, failed and blocked work is visible before it starts. Review runs open the PR-Agent summary report (`review.md` / `review.json`) from the dashboard.
- 41b5fb6: Rename the CLI binary from `sandcastle` to `kiln` (the `sandcastle` binary remains as a backwards-compatible alias). Sandcastle stays the name of the framework; `kiln` is the overarching project's command.

### Patch Changes

- 20be18c: Align the orchestration title with the Run history heading and place it above the overview card.
- 7430f27: `sandcastle docker build-image` and `sandcastle podman build-image` now say when the project has no Dockerfile (or Containerfile), or when the `--dockerfile`/`--containerfile` path does not exist, instead of reporting a Docker failure with "Is Docker running?". Native sandboxes don't need an image.
- 7fdca8c: Fix `claudeCode()` prompts that start with a slash command (`/code-review`, a user-invoked skill) never expanding. The print command ended in `-p -`, and Claude Code passed that `-` to the model as the first token of the prompt, so the slash command was no longer at the start. The prompt is still delivered on stdin; only the trailing `-p -` is dropped (`--print` is already passed). Thanks @andrewkcorcoran!
- 662d681: Add `"max"` to the `codex()` provider's `effort` option. It maps to `model_reasoning_effort="max"`. Thanks @joe-alphafox!
- 165ee55: Make the dashboard file-backed and VCS-aware: state persists across restarts, Git repositories are supported alongside Jujutsu, and only named Jujutsu bookmarks are shown.
- 20be18c: Give the run history cards space between their right edge and the scrollbar at desktop and mobile widths.
- 20be18c: Use deliverable titles for unnamed orchestrations, keep unselected past runs compact, and show concise failure reasons with full diagnostics available in phase detail. Add a direct link from each phase back to its orchestration overview.
- 20be18c: Show interrupted Kiln orchestrations as Aborted after shutdown or restart. The dashboard shows the reason and keeps completed steps and logs available.
- 20be18c: Put the New run button beside Runs in the dashboard sidebar.
- 20be18c: Add a read-only Project settings page beside the active dashboard workspace to show the project's saved defaults.
- 165ee55: Store dashboard run state in a dedicated `.sandcastle-dashboard/` directory (created on demand) instead of `.sandcastle/`, and add it to `.gitignore`.
- 20be18c: Use contrasting fills and spacing for dashboard panels, controls, and selections in both themes.
- 20e5579: The `.env.example` that `sandcastle init` writes for the GitHub Issues tracker now names the extra token permissions an agent needs to push branches and open pull requests (Contents and Pull requests, both read and write). It also scaffolds `GH_HOST` (and a commented `GH_ENTERPRISE_TOKEN`) for GitHub Enterprise Server. Thanks to Adam Rackis and @Rakurai for the reports.
- 5cd8fd3: Fix the `parallel-planner` and `parallel-planner-with-review` templates stranding finished branches. The merge phase only took branches whose implementer made commits in the current cycle, so a branch advanced in an earlier cycle but never merged dropped out for good: its implementer found the work already done, made no new commits, and the merger never saw it. The merge phase now asks git which branches are ahead of the current branch (`git rev-list --count HEAD..<branch>`). Thanks @a9a4k!
- 8c2c568: `sandcastle init` now installs the maintained `@earendil-works/pi-coding-agent` package for the Pi agent (in the scaffolded Dockerfile and the host install hint) instead of the deprecated `@mariozechner/pi-coding-agent`. Thanks @babyspectrum!
- da13b29: `noSandbox()` keeps multi-byte UTF-8 characters whole when a command's stdout or stderr splits one across two chunks. Before, each chunk was decoded on its own, so CJK text or emoji could come back as replacement characters (`�`). Thanks @KennyMcSimpson!
- 85d0564: Use the same working-copy check for CLI and dashboard orchestration. Recognize empty Jujutsu diffs and ignore generated Kiln run data.
- 4a3bc00: Pi now finds the models you configured on the host inside the sandbox. A sandbox gets a private home, so pi in it knew none of the custom providers in your `~/.pi/agent/models.json` and reported the model as missing (`Model "provider/model" not found`). Sandcastle copies that catalog into the sandbox's pi config dir before the agent runs; declare the provider's key in `.sandcastle/.env` (`TOKENHARBOR_API_KEY=`) and it reaches the agent like any other credential.
- 06d0fc7: `pi()`: `IterationResult.usage` is now filled from pi's stream, with the token counts of the iteration's last model call, as for the other agents. Thanks @Vistyy for the report.
- 20be18c: Use a configured gateway credential before falling back to OpenCode for PR-Agent. Summarize preflight failures without exposing provider diagnostics.
- 475fc5b: Resolve the repo's real path when a run starts, so Claude Code session capture and resume work when the repo is reached through a symlink (macOS's `/tmp` → `/private/tmp`, for instance). Thanks @bfs2021.
- eb8c793: `createSandbox()` and `worktree.createSandbox()` now reject when a sandbox `onSandboxReady` hook exits non-zero, naming the command, its exit code and its stderr, and close the sandbox that just started. Before, a failed setup command (say, `npm ci`) was ignored and the sandbox came back as if setup had worked. Thanks @enwaiax!
- 20be18c: Explain connection failures when loading a review report, provide a Retry button, and retry unavailable reports when the dashboard reconnects.
- b6e5a31: `sandbox.run({ logging: { type: "stdout" } })` on a `createSandbox()` sandbox now shows the agent's text, tool calls and run status in the terminal, as `run()` does. Before, it printed nothing unless `verbose` was on. Thanks @zero-two-rafaeltab!
- 676c8c5: Report signal-terminated commands as failures in the Docker and Podman sandbox providers, so interrupted agents are no longer mistaken for successful runs. A command killed by a signal now returns `exitCode: 1` instead of `0`. Thanks @cookerpapa!
- 2a00a32: `claudeCode()`: `Skill` tool calls now show in the run log and as `toolCall` events, with the skill's name as the argument. Thanks @marcoscale98 for the report.
- 20be18c: Skip PR-Agent when a task branch has no patch against its orchestration base. Record why the review was skipped, keep implementer and reviewer phases visible on deliverables, and format review findings and messages in the dashboard.
- ed8e716: Declare `@standard-schema/spec` as a dependency. The public types (`Output.object`'s `schema`) import `StandardSchemaV1` from it, so without it installed TypeScript could not resolve those types. Thanks @Vistyy for the report.
- 7a8cf5c: Structured output now works when an agent splits its tagged reply across several assistant messages. Claude Code can continue a long reply in a new message and then repeat only the last message as its final result, so `run()` saw the closing tag without the opening one and threw "Structured output tag <result> not found". `run()` now reads the whole streamed reply in order, and `stdout` holds it once, without the repeated last message. This also applies when a hanging agent is completed by the completion timeout. Thanks @cookerpapa!
- 72b2011: `vercel()`: a streamed `exec` now delivers a last output line that has no trailing newline to `onLine` (`printf 'a\nb'` gives `["a", "b"]`, not `["a"]`).
- e61d4fb: Fix `sandcastle init` never creating the `Sandcastle` GitHub label on Windows. The `gh label create` command ended in a Unix-only `2>/dev/null`, which `cmd.exe` rejects, and the failure was silently ignored. The redirect was redundant, since the command already runs with `stdio: "ignore"`, so it is removed. Thanks @AntonioGassner!
- 2f89f16: `packageCacheDirs` now builds its paths for the platform it is given, not the host's. A Windows host asking for a Linux or macOS layout gets the POSIX paths it asked for instead of backslash-separated ones.

## 0.14.0

### Minor Changes

- d99fff8: Add an E2B isolated sandbox provider, `e2b()` from `@ai-hero/sandcastle/sandboxes/e2b`. It needs the optional `e2b` peer dependency and `E2B_API_KEY` (or the `apiKey` option). Use a template that ships your agent's CLI, such as `e2b({ template: "claude" })`.
- 8783573: Add `modal()`, an isolated sandbox provider for [Modal](https://modal.com) sandboxes, at `@ai-hero/sandcastle/sandboxes/modal`. Install `modal` (an optional peer dependency) and set `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET`, or pass `tokenId` and `tokenSecret`. By default it builds a `node:24-bookworm` image with Claude Code installed; pass `image` for your own. Sandboxes live for an hour unless `timeoutMs` says otherwise, and `sandboxId` is the Modal sandbox id.
- 775a8df: Add `sprites()`, a Fly.io Sprites isolated sandbox provider, at `@ai-hero/sandcastle/sandboxes/sprites`. It needs `@fly/sprites` (an optional peer dependency, which asks for Node 24 or later) and a token in `SPRITES_TOKEN` (or `SPRITE_TOKEN`, or the `token` option). Each sandbox is a new Sprite with the repo at `/home/sprite/workspace`; `sandboxId` is the Sprite's name. Sprites persist until deleted, so Sandcastle deletes the Sprite on `close()`, when setup fails, and from a background process when the run is interrupted or exits without closing it.

### Patch Changes

- 73ce215: docker() and podman(): the worktree admin directories can no longer be renamed from inside the sandbox.
- 14507d6: Add a Glossary page to the user docs (`docs/guide/glossary.md`, in the Reference group) that defines every term in one place. Guide pages no longer open with definition blocks; instead, each page links the first mention of a term to its glossary entry.

## 0.13.0

### Minor Changes

- 0210ba0: Add session resume to the `copilot()` agent. Sandcastle now captures each Copilot session's `events.jsonl` to `~/.copilot/session-state/<id>/` on the host, and `r.resume()` (or `resumeSession`) copies it back into the sandbox and runs `copilot --resume=<id>`. Opt out with `copilot(model, { captureSessions: false })`. The Copilot CLI has no fork, so `r.fork()` throws a `ForkNotSupportedError` naming `copilot` before any sandbox starts.
- cd39292: Add session resume to the `cursor()` agent. Sandcastle now captures each Cursor chat's `store.db` to `~/.cursor/chats/<md5-of-cwd>/<chat-id>/` on the host, byte for byte, and `r.resume()` (or `resumeSession`) copies it back into the sandbox and runs `agent --resume=<id>`. Opt out with `cursor(model, { captureSessions: false })`. The Cursor CLI has no fork, so `r.fork()` throws a `ForkNotSupportedError` naming `cursor` before any sandbox starts.
- 734adb6: Fix the `Context window: NNNk` line so it shows the last model call's input tokens (cache included) for every agent, never a running total. claudeCode now reads it from the stream, so it also shows on noSandbox, vercel and with `captureSessions: false`. codex reads it from its captured session instead of the cumulative `turn.completed` total, and shows the model's limit (`34k / 258k`). pi, opencode and copilot now show it. cursor shows none, because it reports only a whole-turn total. When an iteration fails, the line still shows for the iterations that finished. New `IterationResult.contextWindow` (`{ tokens, limit? }`).
- 2472e66: `sandcastle init` with `--sandbox bwrap` or `--sandbox seatbelt` now checks the host: it warns, with the exact install command, when the sandbox tool or the chosen agent's CLI is missing, and still writes the files. With the beads issue tracker it scaffolds an identity mount of `.beads/` (at its host path, with `BEADS_DIR` set to match) and skips the bd version warning, since the host's own `bd` is used. With GitHub Issues, the next steps say to put `GH_TOKEN` in `.sandcastle/.env`.
- 5d4d06b: `sandcastle init` offers the native sandbox providers. The interactive prompt lists the host OS's native provider first and preselects it, marked "(recommended)": `bwrap` on Linux (and WSL2), `seatbelt` on macOS, then Docker and Podman. `--sandbox bwrap|seatbelt|docker|podman` is accepted on any OS. A native provider scaffolds no Dockerfile or Containerfile and has no build-image prompt, `--build-image` flag or build-image next step; the main file imports the chosen provider. Non-interactive `init` still requires `--sandbox`, and `init --sandbox docker` is unchanged.
- de65fb3: Add `bwrap()`, a native sandbox provider for Linux and WSL2, at `@ai-hero/sandcastle/sandboxes/bwrap`. It runs each command in Bubblewrap, with no image and no daemon: the host's system dirs read-only, the worktree at its host path, a private home at `/home/agent` and a private `/tmp` (both removed on close), its own PID namespace (every process the command started dies with it, even when your Node process is hard-killed: SIGKILL, the OOM killer), the host network, and only the env vars Sandcastle passes in. `exec` with `sudo: true` rejects, and `interactive()` with a native provider throws `NativeInteractiveNotSupportedError`.

  Constructing `bwrap()` checks once per process that Bubblewrap is usable, and throws a new `NativeSandboxUnavailableError` (exported from `@ai-hero/sandcastle`, with `message` and an optional `fixCommand`) if it isn't: on a non-Linux OS (use `seatbelt()` on macOS), when `bwrap` isn't on `PATH` (the fix is your distro's install command), or when the kernel blocks unprivileged user namespaces (Ubuntu 24.04+ AppArmor; the fix is an AppArmor profile for `bwrap`). It throws before any worktree exists and never falls back to running unsandboxed.

  `bwrap()` runs your host's agent CLI with no image: every directory on the host `PATH` is readable inside the sandbox, plus the install root of each executable symlinked from one (an nvm-installed `codex`, a `claude` in `~/.local/bin`), and the child's `PATH` is the host `PATH` filtered to what it can see. The install root is the executable's package when it sits under a `node_modules` dir, and otherwise only the executable's own directory, so an `npm link`ed checkout or a stray `package.json` above your projects doesn't expose them. A `PATH` entry equal to your home directory or an ancestor of it, and an install root holding a `.git`, are never mounted. `seatbelt()` resolves its toolchain by the same rules. Add other paths with the `mounts` option: each appears at its own host path, so `sandboxPath` must equal `hostPath` (`bwrap()` throws otherwise), and `readonly` defaults to `false`.

- 6a12a94: Add `seatbelt()`, a native sandbox provider for macOS 14 or later, at `@ai-hero/sandcastle/sandboxes/seatbelt`. It runs each command under the system `/usr/bin/sandbox-exec` with a deny-by-default Seatbelt profile, with no image and no daemon: the host's system toolchain and `PATH` dirs read-only, the worktree and git dirs read/write at their host paths, a private home and temp dir (both removed on close), the host network, and only the env vars Sandcastle passes in plus `PATH`, `HOME` and `TMPDIR`. The git control files stay read-only and the dirs holding them can't be renamed aside. The agent can't signal your processes, though Seatbelt can't fully hide them. Each `exec` leads its own process group, which is killed when it exits, on close, on shutdown and, through a small host watchdog, when your Node process is hard-killed (SIGKILL, the OOM killer). A known limit: a process that leaves its group with `setsid` or `setpgid` survives all of these, still under the Seatbelt profile. Copies to and from `/home/agent` land in the private home. Session capture and resume work for every agent, including opencode session export and Claude Code subagent transcripts. Add other paths with `mounts` (each at its own host path, as for `bwrap()`). `exec` with `sudo: true` rejects, and `interactive()` throws `NativeInteractiveNotSupportedError`.

  Constructing `seatbelt()` checks once per process that Seatbelt works, and throws `NativeSandboxUnavailableError` if it doesn't: on a non-macOS OS (use `bwrap()` on Linux or WSL2), on macOS older than 14, or when `sandbox-exec` is missing or fails (for instance inside another Seatbelt sandbox). There is no install command on macOS, so the error has no `fixCommand` and points to `docker()`. It never falls back to running unsandboxed.

- 57faed6: Add session resume and fork to the `opencode()` agent. OpenCode keeps sessions in its SQLite database, so after each run Sandcastle runs `opencode export <id>` in the sandbox and stores the JSON under `~/.local/share/opencode/sandcastle-sessions/<id>.json` on the host. `r.resume()` (or `resumeSession`) copies it back, runs `opencode import`, and continues with `opencode run --session <id>`; `r.fork()` adds `--fork`, so the fork gets a new session id and the parent is left alone. Opt out with `opencode(model, { captureSessions: false })`.
- e9b1ce1: A `BindMountSandboxHandle` can now report `sandboxHomedir` and `sandboxTmpdir`: the agent's home and a writable temp dir, as commands inside the sandbox see them. Session capture and resume build every path they use inside the sandbox from these (the Claude Code projects dir and its subagent transcripts, the Codex, pi, Cursor and Copilot session dirs, and the opencode export file) instead of a fixed `/home/agent` and `/tmp`. Both are optional and default to `/home/agent` and `/tmp`, so `docker()`, `podman()` and custom providers behave as before, and an explicit `sessionStorage` sandbox dir still wins.

### Patch Changes

- 94c8953: `sandcastle init --issue-tracker beads` now checks the host's `bd version` against the image's pinned bd 1.3.2 and warns on a mismatch. Every beads sandbox opens the host's `.beads/` with the image's bd, which migrates the database; an older host bd then fails to create issues (`fk_events_issue`). The warning names both versions and says which one to change.
- b6cb2bb: Fix the beads issue tracker in worktree sandboxes. `sandcastle init --issue-tracker beads` now scaffolds a `sandboxOptions` that every sandbox call receives: a mount of the host's `.beads/` and `BEADS_DIR` pointing at it, so merge-to-head and branch sandboxes share the host's beads database instead of failing with "no beads database found". The beads image now installs a pinned, checksum-verified bd release (`ARG BEADS_VERSION`, default 1.3.2) instead of the unpinned main-branch install script.
- 912b7ef: `bwrap()` now removes each sandbox's private home and `/tmp` when a run is interrupted. Before, SIGINT or SIGTERM (a Ctrl-C) killed the sandbox's processes but left a `sandcastle-bwrap-*` dir in the host's temp dir, holding the agent's home (`.claude/`, `.claude.json`, `.gitconfig`), one more after every interrupt. The same removal runs when the process exits without closing the sandbox.
- 00cfde0: Add a `capDrop` option to `docker()` and `podman()`. Each listed Linux capability (named without the `CAP_` prefix, or `"ALL"`) is passed to `docker run`/`podman run` as its own `--cap-drop` flag, so a sandbox can run without capabilities such as `NET_RAW`. The names are typed as `LinuxCapability`, so a misspelt one fails at compile time.
- a9a04cc: Fix Claude Code session capture for repo paths containing `.` or other non-alphanumeric characters. `encodeProjectPath` now names the `~/.claude/projects/` directory exactly as Claude Code does: every character that isn't an ASCII letter or digit becomes `-` (including `.`, `_`, spaces and a Windows drive colon), and names over 200 characters are truncated with Claude Code's hash suffix. Previously only path separators were replaced, so a captured session for a repo like `~/repos/my.app` landed in a directory `claude --resume` never looks in, and native sandboxes failed session capture for every worktree under `.sandcastle/worktrees`.
- 516a8d0: Fix `copyToWorktree` so each path lands at the same relative path in the worktree: a directory that already exists there (e.g. one holding tracked files) is merged into instead of nested (`cfg/cfg`), and missing parent directories of a nested path (e.g. `deep/a/b/c.txt` under an ignored `deep/`) are created instead of failing the run.
- 26ec236: `createSandbox()` and `worktree.createSandbox()` now pass the agent provider's `env` (e.g. `claudeCode(model, { env })`) to the agent on each `sandbox.run()`. It was silently dropped, because the container starts before an agent is chosen. The env is exported for that run's agent process only, and keys that overlap the sandbox provider's `env` are rejected, as in `run()`.
- 21e4c55: Fix `{{TARGET_BRANCH}}` under `createWorktree()`: `wt.run()` and `wt.interactive()` now set it to the host's current branch, as `run()` and `interactive()` do, instead of the worktree's own branch.
- 43a38c8: Show cursor's tool calls in the run log again. Current Cursor CLIs report shell commands as `shellToolCall` and file writes as `editToolCall`, which the parser didn't know, so a cursor run showed prose only. They now display as `Bash(<command>)` and `Edit(<path>)`.
- bf39c6f: Restructure the user docs in `docs/guide/` around the glossary: one page per major term (core concepts, sandbox providers, branch strategies, agent providers, agent sessions, iterations, structured output, prompts, hooks, init, run logs), each opening with the term's definition, plus a Reference group for `run()` and the CLI. The glossary is now `GLOSSARY.md` (was `CONTEXT.md`).
- 5ec951f: Move the user docs out of `README.md` into one page per topic under `docs/guide/`, ordered by `docs/guide/toc.json`. The README keeps the overview and links to every page; the same pages are published at aihero.dev/sandcastle.
- 5999abe: Fix the Codex `.env.example` template written by `sandcastle init`: it now uses `CODEX_API_KEY` (the only API-key variable `codex exec` reads from the environment) instead of `OPENAI_KEY`, which nothing read.
- 8adb685: Make `daytona()` work on Daytona's default snapshot. The repo now syncs into `<workdir>/workspace`, which the `daytona` user can create, instead of replacing the home directory. The resolved env (`.sandcastle/.env` keys, `daytona({ env })`, the agent's env) now reaches the sandbox as `envVars`, with explicit `create.envVars` taking precedence. The `@daytona/sdk` peer range is widened to `>=0.164.0 <1.0.0`.
- 50c51b9: Fix a streamed `exec` on `daytona()` hanging forever when the command runs `exit N`. Daytona runs session commands in one long-lived shell, and a top-level `exit` ended that shell, so no exit code was ever recorded. The provider now runs each streamed command in a subshell, so it returns with exit code `N`. Should the session shell die some other way, the call now fails with an error within about 15 seconds instead of hanging.
- cc07b94: Fix `daytona()` dropping `stdin`, so `claudeCode` got the prompt `-` and made no commits. The provider now writes stdin to a file in the sandbox and redirects it into the command. A failed non-streamed command on Daytona also now reports its output as `stderr`, so the error says why it failed and not just its exit code.
- 2947f70: Shell expressions (`` !`command` ``) inside HTML comments in a prompt file no longer run. Before, the blank template's scaffolded `prompt.md` ran its own commented-out examples, so it failed as shipped (for example `gh issue list … exited with code 4`).
- c70820f: Fix README Quick start: correct the mislabelled `// 3.` comment to `// 4.` under step 4, and reword step 3 to copy `.sandcastle/.env.example` to `.sandcastle/.env` before filling in values, matching the command order.
- d4f20bb: Fix `copyToWorktree` on isolated sandboxes (Vercel, Daytona): paths are now read from your repo instead of the fresh worktree, so gitignored files like `.env` and `node_modules` actually reach the sandbox. Before, they were silently skipped.
- 2226242: Close sandboxes whose provider `create()` finishes after the container start timeout (or after the run is interrupted), so a slow Daytona, Vercel, Docker or Podman create no longer leaves a sandbox running with no handle.
- 45005dd: Close isolated (remote) sandboxes such as Daytona and Vercel when setup fails after `create()`. A failed or timed-out sync-in or `copyToWorktree` copy-in no longer leaves the sandbox running.
- 074cc43: Fail the run when the agent reports an error in its own stream, even if it exits 0. pi (an `agent_end` whose last message has `stopReason: "error"`) and opencode (an `error` event) both exit 0 after an API error, so `run()` used to log "Run complete" with no commit. Claude Code and Cursor `result` lines with `is_error: true`, Codex `turn.failed`, and Copilot `error` events are surfaced the same way. Custom agent providers can emit the new `error` `ParsedStreamEvent`.
- a4fe634: Fix verbose file logging: each raw JSON stream line now starts on its own line. Previously a raw line could be written onto the end of a line of agent text that had no trailing newline.
- 3633232: Fix `vercel()` leaking a sandbox when its setup fails inside the provider's `create()`, such as creating the worktree folder. The sandbox now stops before the error is thrown, instead of running until Vercel's timeout.
- 74d0da5: Make `vercel()` work on Vercel's default image. Setup failed on every call with no `runtime`, because the default image has no `/vercel/sandbox` folder and the provider created the worktree folder without its parents. It now creates it with `mkdir -p`. The `runtime` docs now say the default image ships the `claude` CLI, and the named runtimes (`node24`, `node22`) ship none.
- d90297e: `vercel()` now reads `VERCEL_TOKEN`, `VERCEL_TEAM_ID` and `VERCEL_PROJECT_ID` from the environment when the matching options aren't passed. Before, a token in the environment was ignored and `vercel()` failed with "Could not get credentials from OIDC context". A token without a team or project id now fails naming the missing variable.
- d6263d2: Fix `vercel()` dropping `stdin`, so `claudeCode` (and pi, and codex resume) got the prompt `-` and the run "succeeded" with no commits. The provider now writes stdin to a file in the sandbox and redirects it into the command, as `daytona()` does.
- 05c12ce: Fix `noSandbox()` on Windows mangling agent commands (#940). cmd.exe doesn't understand the POSIX quoting in Sandcastle's commands, so `--model 'claude-fable-5'` reached the agent CLI with the quotes attached, and prompts containing `&`, `|` or `%` were cut short or interpreted. On Windows, `noSandbox()` now splits a simple command into its arguments and starts the program directly; `.cmd` npm shims are run through cmd.exe with correct escaping. An argument a `.cmd` shim can't receive (a newline, or a command line over cmd.exe's 8191-character limit) now fails with a clear error instead of being silently cut short. Commands that use shell syntax still run through cmd.exe as before.
- d2e0360: Copy `createWorktree({ copyToWorktree })` files into isolated sandboxes (Daytona, Vercel) started by `wt.run()`, `wt.interactive()` and `wt.createSandbox()`. They were copied into the host worktree only, and the git-bundle sync-in dropped them because they are usually gitignored.
- e9bd882: Security: with a bind-mount sandbox provider (`docker()`, `podman()`, or a custom `createBindMountSandboxProvider`), a sandboxed agent could make the git commands Sandcastle runs on the host execute code, outside the sandbox, through files it could write in the repo's `.git`. This is fixed. Sandcastle now mounts `.git/config`, `.git/hooks`, `.git/info`, the worktree's `.git` file and its `commondir` read-only in the sandbox, and every git command it runs on the host checks where the repo's `.git` leads and ignores repository hooks and program-running repository config (your global and system git config still applies). As a result, `git config` without `--global` now fails inside the sandbox, and host-side merges no longer run the repository's hooks. Isolated providers (`vercel()`, `daytona()`) were not affected. Thanks to the reporter of #1010.
- 79664a7: Security: with an isolated sandbox provider (`vercel()`, `daytona()`, or a custom `createIsolatedSandboxProvider`), a sandboxed agent could make sync-out write files outside the host worktree, because the host trusted the file paths the sandbox reported. This is fixed. Sync-out now refuses an absolute path, a `..` segment, a path inside `.git`, a symlink on the host that leads outside the worktree, and a patch that would create a symlink pointing outside it, and fails with the new `SyncOutPathError` rather than skipping the file. Separately, for every provider, the `git fetch origin` Sandcastle runs when it reuses a worktree (and every other git command it runs on the host) could be made to run a program the repo chose, through a remote helper URL or a program planted on a `PATH` entry inside the repo or relative to it. Host git now ignores those `PATH` entries, runs `git` by absolute path, and only allows the `file`, `git`, `http`, `https` and `ssh` transports unless you set `GIT_ALLOW_PROTOCOL` yourself. Bind-mount providers (`docker()`, `podman()`) were not affected by the sync-out issue.
- 5c472c8: Host-side git calls no longer resolve each `PATH` entry one after another before running. The check now resolves them concurrently. On WSL, where `PATH` carries dozens of slow `/mnt/c` entries, this saves about 100ms per git call, which adds up to seconds across a run's sync steps.
- 4ee20c4: Stop a host hook's whole process tree when it times out or is aborted. Before, `run()` rejected with "Host hook '…' timed out" but the hook (and anything it started, such as `sleep` in `sleep 15; echo late > f`) kept running and wrote its side effects after the run was over. A `copyToWorktree` copy that times out now kills its `cp` too.
- d9b6573: Validate timeout options up front: `idleTimeoutSeconds`, `completionTimeoutSeconds` and every `timeouts.*Ms` key now reject zero, negative or `NaN` values with an error naming the option, before any worktree or sandbox is created. Error messages no longer point to CLI flags that don't exist: the idle-timeout error names the `idleTimeoutSeconds` option (not `--idle-timeout`), and passing both prompt sources says `prompt` and `promptFile` (not `--prompt`/`--prompt-file`).
- e0b21ca: `sandcastle init`'s next steps now reflect what init did: the run step uses the detected package manager (`pnpm run sandcastle`, `yarn run sandcastle`, `bun run sandcastle`), the zod step is skipped once zod is installed or already declared, and the `onSandboxReady` note names the detected install command.
- d372b85: Without a TTY, `sandcastle init` now checks every flag it would prompt for (including `--build-image` and `--install-template-deps`) before writing anything, and names all the missing flags in one error. Before, a missing `--build-image` failed only after `.sandcastle/` had been written, leaving a partial scaffold that blocked a rerun.
- 714d033: `sandcastle init` now scaffolds a project consistent with the options it was given. `--image-name` is written into the scaffolded main file (`docker({ imageName })` / `podman({ imageName })`), so the first run uses the image init built rather than the default-named one; the "build later" hint and the custom tracker's setup doc include it too. The opencode and copilot Dockerfiles no longer carry a literal `${SANDBOX_REPO_DIR}` in their comments. `init --agent copilot` declares `COPILOT_GITHUB_TOKEN` instead of `GITHUB_TOKEN`, which the github-issues tracker's `GH_TOKEN` would otherwise shadow.
- df7dd0d: Fix merge-to-head runs naming two different temp branches. `run()` and `interactive()` now create the worktree on the same temp branch they show in the "Started on branch" banner, the log filename, the run summary and `{{SOURCE_BRANCH}}`, instead of generating a second name.
- 185c33f: merge-to-head no longer leaves the host in a bad state when something fails. A failed `run()` deletes its temp branch unless the agent left commits on it (then it's kept, with a message on how to merge or discard it). A failed merge back is aborted, so the host branch is unchanged and the suggested `git merge <temp>` retry works, and the error now includes what git said. A merge-to-head `createWorktree()` deletes its temp branch on `close()` once its commits are on another branch.
- 0e508a3: The exported `OutputDefinition` type is now `OutputObjectDefinition<unknown> | OutputStringDefinition` instead of using `any`. Every `Output.object(...)` value is still assignable to it. Code that reads `.schema` off a plain `OutputDefinition` now gets `unknown` output instead of `any`.
- b7ab23f: Document that `pi()` without `thinking` uses pi's own default (`medium`), which some models reject (e.g. `anthropic/claude-haiku-5-5` with pi 0.73.1), and that `{ thinking: "off" }` fixes it.
- 996dc0a: Fix `r.fork()` with the `pi()` agent: it now passes `--fork <id>` instead of `--session <id>`, so the fork runs under a new session id and leaves the parent's session file untouched. Before, the fork resumed the parent in place, returned the parent's id, and appended to its JSONL.
- 4b22950: Show pi's tool calls in the run log again. Pi names its built-in tools in lowercase (`bash`), which the parser's case-sensitive allowlist dropped, so no `Bash(...)` line appeared and the prose either side of a tool call ran together.
- 38d4258: Fix `IterationResult.sessionFilePath` for pi: it is now the captured session JSONL on the host, as documented, instead of the sessions directory that holds it.
- 4406dbc: `podman()` now removes its container straight away on teardown (`podman rm -f --time 0`). Before, an interrupted run (SIGINT/SIGTERM) could leave the container stuck in `Stopping`, and every normal teardown waited out podman's 10-second stop timeout.
- f45a1e6: The README leads with the native sandboxes, `bwrap()` and `seatbelt()`, in Prerequisites, Quick start and Sandbox Providers, with Docker and Podman second. A new Containment section says what a native sandbox protects against and what it doesn't (kernel escapes, host localhost, process listing and detached processes on macOS), and new notes cover Windows through WSL2, the Ubuntu 24.04+ user-namespace fix, logging in through env, `sudo: true` hooks, `interactive()`, and agents' own sandboxes.
- 462f97b: `RunResult.resume()` and `.fork()` no longer inherit `output` from a structured-output run. Before, the follow-up re-ran the tag check against its new prompt and rejected with `output tag <…> not found in the resolved prompt` unless the prompt repeated the tag. Pass `output` to the follow-up to get structured output from it.
- de312b3: Fix `resume()` and `fork()` rejecting with "promptArgs is only supported with promptFile" after a `promptFile` + `promptArgs` run. The follow-up prompt is inline, so it no longer inherits the original run's `promptArgs`. This covers `run()` and `sandbox.run()` (including a worktree's sandbox).
- cbc2612: `run()` no longer keeps the host process alive after an abort or timeout: agent output that arrives after the agent invocation has settled no longer restarts the idle-timeout and "Agent idle for N minutes" timers.
- 6e20df1: `run()` now keeps its worktree when interrupted, as the `signal` docs say. Aborting via `signal` no longer removes a clean worktree; it prints where the worktree is kept. On SIGINT/SIGTERM, `run()` now prints the kept worktree's path and cleanup command, as `createSandbox()` already did, instead of leaving it behind silently.
- 3afc1fc: `sudo: true` sandbox hooks now run the whole command as root. On `docker` and `podman` they run as the container's root user (`exec --user 0:0`), so they work on the image `sandcastle init` scaffolds, which has no `sudo`. On `daytona` the command is wrapped in `sudo sh -c`, so a compound command (`a && b`) is elevated as a whole, not just its first part. `sandcastle docker remove-image` and `sandcastle podman remove-image` on a missing image now say the image does not exist, instead of asking whether the engine is running.
- 044d842: The `Sandbox` handle from `createSandbox()` and `worktree.createSandbox()` now exposes `sandboxId`, the provider's id for the sandbox, so a process that supervises sandboxes from outside (a run registry, a kill step for stuck runs) can inspect or remove it with the provider's own tools. `docker()` and `podman()` set it to the container name (`docker rm -f <sandboxId>`), `vercel()` and `daytona()` to the vendor's sandbox id. It is `undefined` for `noSandbox()`, `bwrap()` and `seatbelt()`, which have nothing outside the process to address. Custom providers can set `sandboxId` on their bind-mount or isolated handle.
- b5aaa29: Stdout logging no longer breaks streamed agent text mid-word across lines. `ClackDisplay` now buffers text chunks into whole lines and flushes any partial line before the next tool call or status line, and at the end of the run.
- e9bd882: Fix a temp-dir leak on Windows: the `sandcastle-git-*` directory holding a worktree's corrected `.git` file is now removed when the sandbox closes, or fails to start.

## 0.12.0

### Minor Changes

- 1e15922: Bump default Claude Code model from `claude-opus-4-7` to `claude-opus-4-8`. The new default applies to the `DEFAULT_MODEL` constant, the `claude-code` agent entry surfaced by `sandcastle init`, and the scaffolded templates (`blank`, `parallel-planner`, `parallel-planner-with-review`). Passing an explicit model to `claudeCode(...)` is unaffected.
- 0f577a4: Add `sandbox.exec(command, options?)` to the `Sandbox` handle returned by `createSandbox()` (and by `worktree.createSandbox()`). The method delegates to the provider handle's `exec()` and returns the full `ExecResult` — non-zero `exitCode` is surfaced, not thrown — so harnesses can run shell commands (tests, lints, custom verification gates) directly in the same warm sandbox between `run()` calls without reaching for the underlying provider handle. `cwd` defaults to the sandbox repo path so behavior is consistent across providers; pass `cwd` to override.

### Patch Changes

- c505d49: Fix file-mode logging so streamed agent text flows as contiguous prose instead of one chunk per line. Added a dedicated `textChunk` streaming method to the display service (raw, no implied newline in file mode) and pointed the text-delta buffer at it, leaving the line-oriented `text()` for discrete entries like context-window summaries. Structured entries (tool calls, status, summaries) still always begin on their own line, even when they immediately follow a mid-line streamed chunk.

## 0.11.0

### Minor Changes

- 9f3f6d5: Add `maxRetries` to `Output.object` and `Output.string` for built-in retry of structured-output runs. When extraction or validation fails, `run()` resumes the failed agent session and feeds back a token-efficient description of the error so the agent can re-emit a corrected tag, up to `maxRetries` extra attempts (default: `0`). Retries require an agent provider that supports session resumption (`claudeCode`, `codex`, `pi`); calling `run()` with `maxRetries > 0` against a non-resumable provider (`cursor`, `opencode`, `copilot`) fails at entry with a clear error.
- bce86dd: Add `resumeSession` to `sandbox.run()` and expose `.resume(prompt, options?)` / `.fork(prompt, options?)` on `SandboxRunResult`. The new options mirror `RunOptions.resumeSession` and `RunResult.resume()/fork()`, but continue the agent session _inside an existing long-lived `createSandbox()` container_ — so the container, worktree, and on-ready dependencies stay warm across implement → review → edit phases instead of each phase paying container boot. Resume is gated on the session-capture fix in this release; non-bind-mount providers skip capture and therefore have nothing to resume from.

### Patch Changes

- bce86dd: Fix `createSandbox().run()` and `createWorktree().run()` not capturing the agent session on bind-mount providers — `iterations[].usage` stayed `undefined`, and the resulting `"Context window: NNNk"` line never printed. The `reuseFactoryLayer` that both entry points install was dropping `bindMountHandle` from the `SandboxInfo` it passed to the orchestrator, so the session-capture gate (`provider.captureSessions && provider.sessionStorage && sessionId && bindMountHandle`) silently no-op'd. The handle is now plumbed through, gated on `sandbox.tag === "bind-mount"` so isolated and no-sandbox providers still bypass capture cleanly.
- f7879c5: Fix `createWorktree({ branchStrategy: { type: "merge-to-head" } })` not merging the agent's commits back to the host's current branch. `wt.run()`, `wt.interactive()`, and `wt.createSandbox()` previously forwarded the worktree's temp branch as an explicit branch, which routed `SandboxLifecycle` through its "explicit branch" path and skipped the merge step entirely — commits landed on the temp branch but never on HEAD. They now pass `branch: undefined` (so the lifecycle records the host's current branch and merges back to it) while keeping the worktree's source branch alive for subsequent calls.
- 0e1df92: Fix Cursor Dockerfile failing on macOS hosts where the user's GID is `20` (already used by the `dialout` group in `node:22-bookworm`). `groupmod`/`usermod` in the Cursor template now use `-o` (`--non-unique`), matching the other agent templates.
- 702d829: Fix `noSandbox()` failing with `spawn sh ENOENT` in PowerShell / `cmd.exe` on Windows. The provider now routes `exec` commands through `cmd.exe /d /s /c` on Windows and spawns interactive agents with `shell: true` so npm `.cmd`/`.ps1` wrappers (e.g. `claude.cmd`) resolve via `PATHEXT`. POSIX hosts are unchanged.
- 9a895ba: Fix Docker bind-mount sandbox failing on Windows hosts with `too many colons` when launched via `interactive()` (non-head strategy), `worktree.interactive()`, or `worktree.run()`. These three entry points called `resolveGitMounts` but skipped the `patchGitMountsForWindows` step, so the parent `.git` mount kept its `C:\...` sandbox path and Docker rejected the resulting volume string. They now mirror the existing wiring in `SandboxFactory` and `createSandbox`.
- 595e21e: Improve the `WorktreeManager` error raised when the requested branch is already checked out in the host's main working tree (or any other unmanaged worktree). The message now explains why this happens — sandcastle's branch and merge-to-head strategies run the agent in a git worktree under `.sandcastle/worktrees/`, and git refuses to check out the same branch in two worktrees at once — and tells the caller to pick a different branch or switch the main working tree first. No behaviour change: sandcastle still does not attempt smart recovery here.

## 0.10.0

### Minor Changes

- e445b70: Add `verbose` option to the `logging` configuration on `run()`, `createSandbox().run()`, and `createWorktree().run()`.

  When set to `true`:
  - In file mode (`{ type: "file", path, verbose: true }`), every raw stdout line the agent emits is appended verbatim to the same log file at `path` in real time, interleaved with the human-readable log output.
  - In stdout/terminal mode (`{ type: "stdout", verbose: true }`), raw lines are written to `process.stdout`.

  Includes lines the provider's stream parser would otherwise drop (e.g. tool-use blocks for unrecognised tools) — exactly what's needed to debug a stuck or unexpectedly silent agent.

  A new `{ type: "raw"; line; iteration; timestamp }` variant is also surfaced through `onAgentStreamEvent`, so callers forwarding to external observability systems get every raw line too.

## 0.9.0

### Minor Changes

- 47184de: Capture Claude Code subagent / workflow session transcripts to the host alongside the main session. Previously only the main `<sessionId>.jsonl` was copied off the sandbox; transcripts written by the `Agent` tool and the `Workflow` tool under `<sessionId>/subagents/agent-*.jsonl` were lost on teardown. They are now captured with the same sandbox→host `cwd` rewrite. Failure to capture an individual subagent transcript is best-effort and logs a warning; the main session capture remains fatal on failure.

### Patch Changes

- 86aec83: `sandcastle init` now scaffolds `CLAUDE_CODE_OAUTH_TOKEN=` (with a commented `ANTHROPIC_API_KEY=` fallback) for the Claude Code agent, and the next-steps copy points users at `claude setup-token` instead of the closed issue #191.
- 03dcc25: Guard `substitutePromptArgs` against `undefined`/`null` values in `promptArgs`. Previously, a present-but-nullish value (e.g. `{ TITLE: undefined }` from an orchestrator's `JSON.parse` output) bypassed the existence check and crashed with an unguarded `TypeError` on `.toString()`. Now surfaces a clean `PromptError` naming the offending key. `findMissingPromptArgKeys` also treats present-but-nullish values as missing, so the interactive prompt-fill flow asks the user to supply the value rather than failing through.

## 0.8.0

### Minor Changes

- cf92a17: Add `permissionMode` to `claudeCode()` and `approvalsReviewer` to `codex()` — provider-level options for AI-mediated per-tool approval, an alternative to full bypass for AFK host runs (`noSandbox()` + `run()`).

  `claudeCode({ permissionMode: "auto" })` emits `--permission-mode auto` instead of `--dangerously-skip-permissions`. Accepts any of Claude's permission modes: `default`, `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`.

  `codex({ approvalsReviewer: "auto_review" })` swaps `--dangerously-bypass-approvals-and-sandbox` for `-a on-request -s danger-full-access -c approvals_reviewer="auto_review"` so Codex's reviewer agent evaluates each approval prompt.

### Patch Changes

- 932302b: Bump the Codex default model from `gpt-5.4-mini` to `gpt-5.4` in `sandcastle init` scaffolding and the interactive agent picker. The previous default was underpowered for implementation work.
- c6c3026: Fix `opencode()` interactive sessions (and the `init` scaffold's opencode `setupCommand`) seeding the prompt with `-p`, which is the `opencode run`/`attach` basic-auth password flag, not a prompt seed. Use `--prompt` (the TUI's long-form-only seed flag) instead. The TUI pre-fills the textbox but does not auto-submit (see [sst/opencode#3937](https://github.com/sst/opencode/issues/3937)).

## 0.7.0

### Minor Changes

- 22113ca: `sandcastle init` now supports fully non-interactive setup. Every interactive prompt has a paired CLI flag (`--issue-tracker`, `--create-label`, `--build-image`, `--install-template-deps`) on top of the existing `--agent` / `--template` / `--sandbox` / `--model` / `--image-name`. When stdin is not a TTY and a flag is missing for a prompt that would otherwise fire, init fails fast with a message naming the missing flag instead of crashing on the prompt library.

### Patch Changes

- 0b397a1: Strengthen the `simple-loop` and `sequential-reviewer` prompts so an empty pre-expanded `LIST_TASKS_COMMAND` result is treated as ground truth, not as a stale snapshot. The "do not re-query" hint now frames the filtered list as the sole source of truth, and the `# Done` completion criterion explicitly equates an empty list with completion. Prevents the agent from running its own unfiltered `gh issue list` when the filtered list is `[]`.
- c6880a4: Fix `createSandbox` (and `createWorktree`) reusing a stale worktree when called twice for the same named branch. A reused worktree holds a local copy of the branch that never moves on its own, so a re-run loop (review → push fixes → re-run) was reading stale code even though `origin/<branch>` had moved ahead.

  On the **clean** worktree-reuse path of the **branch** strategy, sandcastle now runs `git fetch origin <branch>` followed by `git merge --ff-only origin/<branch>` so the worktree picks up new upstream commits. The refresh only runs when it is provably safe — clean tree and strictly behind origin. **Dirty**, **diverged** (unpushed commits), or **fetch fails** (offline) → skip the refresh, reuse as-is, log why. Fetch failure is non-fatal and never breaks the run. First creation, the merge-to-head strategy, and the head strategy are untouched. See ADR 0003 for the full rationale.

## 0.6.6

### Patch Changes

- ddc26ba: Add `completionTimeoutSeconds` to handle agents that emit the completion signal but never exit. When an agent prints `<promise>COMPLETE</promise>` (or any configured `completionSignal`) but a child process it spawned — a `gh`/git subprocess, a long-lived MCP server, etc. — keeps the exec's stdout pipe open, the parent never reaches EOF. Previously the run waited the full `idleTimeoutSeconds` (default 10 minutes) before failing with `AgentIdleTimeoutError`, discarding any commits the agent had already made. The orchestrator now scans buffered output as it streams, and once a completion signal is detected it swaps the idle timer for a shorter **completion timeout** (default 60 seconds). On expiry the iteration resolves successfully with a warning, `result.commits` and `result.completionSignal` are populated, and session capture runs as normal. The timer resets on every subsequent output line so trailing data (Codex `turn.completed` usage, Claude Code terminal `result`, structured-output tags emitted after the marker) is still captured. A clean process exit always wins the race, so healthy runs gain zero added latency. The new `completionTimeoutSeconds` option (also accepted by `createSandbox()` and `createWorktree()` runs) tunes the window; it is independent of `idleTimeoutSeconds` and is not clamped against it. See ADR 0019.
- e078db5: `Sandbox.run()` (from `createSandbox()`) and `Worktree.run()` (from `createWorktree()`) now emit the run-complete status line and the `Context window: NNNk` line for each iteration with usage data, mirroring the behaviour of the top-level `run()` entry point. Previously these lines only showed up from `run()`, so callers using the lower-level wrappers never saw the completion status or token-count summaries even when usage was available.
- 932aa70: Add resume support to the `pi()` agent provider. Pi sessions captured during a run can now be continued via `RunResult.resume(prompt)` or `run({ resumeSession: "<id>" })`, mirroring Claude Code and Codex. Pi's JSONL session under `~/.pi/agent/sessions/--<encoded-cwd>--/<timestamp>_<id>.jsonl` is captured to the host with its header `cwd` rewritten and resumed back into the sandbox via `pi --session <id>`. Session capture defaults to on; opt out with `pi("model", { captureSessions: false })`. Pi's print-mode `--no-session` flag is no longer hard-coded so iterations are persisted by default.
- 1201b4d: Add a `thinking` option to the `pi()` agent provider. Pass `pi("model", { thinking: "high" })` to forward `--thinking <level>` to the pi CLI. Accepted levels: `"off"`, `"minimal"`, `"low"`, `"medium"`, `"high"`, `"xhigh"`.
- b9b9712: Add typed diagnostics to prompt-expansion errors so a downstream orchestrator can branch on them programmatically instead of parsing the message. `PromptExpansionTimeoutError` now carries `elapsedMs` (the wall-clock time the shell expression actually ran before timing out, measured at the throw site) alongside the existing `timeoutMs`; `PromptError` carries an optional `exitCode` when the failure was a non-zero exit from a `` !`command` `` expansion. Both values are reflected in the formatted error message so a human reading the log can tell a 30s contention timeout from an instant auth failure. Follows ADR-0020 (fail-fast prompt expansion); no retry behaviour changes.
- 72637ae: Replace the `SessionStore`-based public API with pure JSONL transfer helpers. The previous `hostSessionStore`, `sandboxSessionStore`, `codexHostSessionStore`, `codexSandboxSessionStore` exports and the `SessionStore` type were the implementation seam used internally to read/write agent session files. They are now removed in favour of pure-string helpers — `transferClaudeSession(jsonl, fromCwd, toCwd)` and `transferCodexSession(jsonl, fromCwd, toCwd)` — that rewrite a session JSONL without touching the filesystem. Path helpers (`claudeHostSessionPath`, `claudeSandboxSessionPath`, `encodeProjectPath`) and the host-side scan utilities (`findClaudeSessionOnHost`, `findCodexSessionOnHost`, `HostSessionLookup`) are exposed instead, so callers building a custom `AgentSessionStorage` do their own file I/O at the call site. The built-in `claudeCode()` and `codex()` providers are unchanged for end users — only direct consumers of the removed store factories need to migrate.
- 58f335f: Add `RunResult.fork(prompt, options?)` as the sibling of `RunResult.resume()` for fan-out workflows. Both run exactly one iteration that continues from the last captured agent session, but `.fork()` leaves the parent session JSONL intact and writes the child under a new session id — the underlying mechanism is `claude --resume <id> --fork-session` for Claude Code and `codex exec fork <id>` for Codex. `fork` is present only on results from providers with `sessionStorage` (Claude Code, Codex).

  Fork isolates the agent session only — not the branch, worktree, or sandbox. Safe concurrent fan-out (`Promise.all([r.fork(a), r.fork(b)])`) requires giving each child a distinct branch via `branchStrategy: { type: "branch", branch: "..." }`; the default `head` and `merge-to-head` strategies are not safe for concurrent forks. See ADR 0018 for the design rationale and the fan-out caveat.

  Also: `generateTempBranchName` now appends a 6-hex-char random suffix to its `sandcastle/<YYYYMMDD-HHMMSS>` format. The previous second-granularity timestamp collided under any concurrent invocation, not just fork.

- b46dae7: Fix `syncOut` failing on the second run against the same isolated sandbox. `git am` rewrites SHAs on the host, so on every run after the first the previous host `HEAD` was unknown to the sandbox and `git format-patch hostHead..HEAD` aborted with `fatal: Invalid revision range`, losing the run's commits when the sandbox was torn down.

  `syncOut` now tracks the last-synced commit in a sandbox-owned ref `refs/sandcastle/sync-base` and uses it as the patch base, falling back to host `HEAD` only when the ref is absent (run 1). The same ref is read by `SandboxLifecycle` via the new exported `countCommitsToSync` helper, fixing the related "No commits to sync out" misreport on run 2+. See ADR 0017.

## 0.6.5

### Patch Changes

- 0b2ec99: Detect the host package manager (npm, pnpm, yarn, or bun) during `sandcastle init` and use it for the install commands shown in the next steps. For templates that import `zod` on the host (the planner templates), init now offers to install it with the detected package manager when it isn't already declared — preventing the `ERR_MODULE_NOT_FOUND: Cannot find package 'zod'` crash on the first run.

## 0.6.4

### Patch Changes

- 157dafc: Add a hint to the `sequential-reviewer` and `simple-loop` implement prompts noting that the issue list is already filtered and discouraging an unfiltered re-query, so the agent is less likely to bypass the configured label filter when the list is empty.

## 0.6.3

### Patch Changes

- 1a7e2f5: Add a "Custom" issue tracker option to `sandcastle init`. Selecting it scaffolds the project in a deliberately broken-until-configured state plus a `.sandcastle/SETUP_ISSUE_TRACKER.md` prompt you feed to your coding agent, which wires up your own issue tracker by editing the scaffolded files in place. Init skips the image build for this option (the Dockerfile is intentionally unfinished) and prints a per-agent setup command in the next steps.
- 8f79a12: Use the scoped package name (`@ai-hero/sandcastle`) in the quick-start docs so `npx` resolves this package rather than the unrelated unscoped `sandcastle` package on npm. Also refresh the docs site getting-started page, which referenced removed `sandcastle init`/`sandcastle run` commands.
- b7595bc: Rename the "backlog manager" concept to "issue tracker" across `sandcastle init` — the selection prompt now reads "Select an issue tracker:", and the generated Dockerfile placeholder is `{{ISSUE_TRACKER_TOOLS}}`. Pure rename with no behaviour change.

## 0.6.2

### Patch Changes

- b141975: The `codex()` agent provider now surfaces per-iteration token usage from its `turn.completed` stream events, so the `Context window: NNNk` line is reported for Codex runs (previously only Claude Code). Codex's `{ input_tokens, cached_input_tokens, output_tokens }` shape is mapped onto Sandcastle's usage model with the cached portion counted as cache-read tokens, avoiding double-counting in the display. Usage flows directly from the stream, so it works even when session capture is disabled or there is no bind-mount.

## 0.6.1

### Patch Changes

- e2c5431: `copilot()` agent provider now parses the `copilot --output-format json` JSONL stream. Text deltas (`assistant.message_delta`), `bash` tool calls (`tool.execution_start`), the final assistant message (`assistant.message`), and the session id (terminal `result` event) are surfaced as `StreamEvent`s, so the Orchestrator's `result.stdout`, `logging.onAgentStreamEvent` timeline, and stderr-empty error fallback now work for Copilot the same as they do for Claude Code, Codex, and Pi. Previously `parseStreamLine` was a no-op.
- d0afa21: Make planner branch names deterministic. The parallel-planner and parallel-planner-with-review templates previously asked the agent to assign a branch name in the format `sandcastle/issue-{id}-{slug}`, where the slug was re-derived on every planning iteration. Because each iteration runs a fresh agent, this produced a different branch each time, forking new branches off HEAD and discarding accumulated progress. The format is now the deterministic `sandcastle/issue-{id}`, so re-planning the same issue resumes the existing branch.
- abac106: Fix `resumeSession` precheck false-negative for the no-sandbox provider. When running on the host with no sandbox, the agent writes its session in place under a cwd-derived directory that Sandcastle was reconstructing from the host repo path — missing the worktree path, symlink-resolved paths (e.g. macOS `/tmp` → `/private/tmp`), and the agent's `.`→`-` encoding. The precheck now locates the session by its unique id via a new `findByIdOnHost` capability on `AgentSessionStorage`, so no-sandbox resume works regardless of how the agent encodes its cwd. Sandboxed (docker/podman) runs are unchanged.
- f34bf0a: Add a `copilot` agent provider for [GitHub Copilot CLI](https://docs.github.com/en/copilot/concepts/agents/about-copilot-cli) (`@github/copilot`). Use it like the other agent factories: `copilot("claude-sonnet-4.5")`. Authentication is via `COPILOT_GITHUB_TOKEN`, `GH_TOKEN`, or `GITHUB_TOKEN`. `sandcastle init` now offers GitHub Copilot CLI as an agent option, with a Dockerfile that installs the CLI via `npm install -g @github/copilot`.
- 6bcaa7a: The `parallel-planner` and `parallel-planner-with-review` init templates now parse the planner's `<plan>` output with `Output.object` and a Zod schema instead of a bespoke regex helper. The templates depend on Zod, but any [Standard Schema](https://standardschema.dev) validator (Valibot, ArkType, …) works; `sandcastle init` now reminds you to install one. A missing tag or malformed plan JSON now throws `StructuredOutputError`.
- f64e203: Fix the `sequential-reviewer` template processing the entire backlog in a single pass: the implementer now runs for one iteration so each outer loop handles one issue on its own branch, and the loop stops once the backlog is exhausted. Also fix the empty review diff in both `sequential-reviewer` and `parallel-planner-with-review` templates — `review-prompt.md` now diffs the branch against `{{TARGET_BRANCH}}` (the fork point) instead of `{{SOURCE_BRANCH}}`, which equals the branch itself and always produced an empty diff.
- 6165660: Share a single `SIGINT`/`SIGTERM`/`exit` handler across sandboxes. Previously every `createSandbox()`, `docker()`, and `podman()` sandbox added its own process signal listeners, so running more than ~5 concurrent sandboxes tripped Node's `MaxListenersExceededWarning`. Cleanup now routes through one shared registry that installs a single listener per event and fans out to each sandbox's teardown.

  Behavior change on interrupt: with a Docker/Podman sandbox, the container's signal handler used to call `process.exit` before `createSandbox()`'s handler ran, so the "Worktree preserved" recovery guidance was silently skipped. The shared handler runs every teardown (container removal **and** the guidance) before exiting once with code 1, so the guidance now prints on `Ctrl-C`.

- 46eb483: Fix worktree creation failing under non-English git locales. `WorktreeManager` matched git's human-readable stderr (e.g. "invalid reference") to decide control flow, but git localizes those strings, so in a non-English locale the new-branch fallback never fired and worktree creation broke outright. Git is now invoked with `LC_ALL=C` so its messages are always English and machine-stable.

## 0.6.0

### Minor Changes

- bc9216f: Add a `cursor()` agent provider. Cursor is selectable during `sandcastle init` (with a provider-specific Dockerfile and `CURSOR_API_KEY` env scaffold) and importable directly as `cursor(model, options?)`. Print mode runs the Cursor Agent CLI with `--output-format stream-json`, passing the prompt as a positional argument (guarded against the argv size limit) and parsing Cursor's top-level `tool_call` events. Cursor is non-resumable (no filesystem-backed session storage), consistent with ADR 0012/0016.

### Patch Changes

- 8562a7e: Fix the Beads `CLOSE_TASK_COMMAND` template, which passed the completion message as a positional argument (`bd close <ID> "Completed by Sandcastle"`). `bd close` parsed it as a second issue ID and errored. It now uses the `--reason=` flag.
- 825aadf: Fix `RangeError: Invalid string length` crash on long agent runs. When streaming `exec` output via `onLine`, sandbox providers accumulated every line and joined them into one string at completion; past V8's ~512MB max string length this threw inside a `close` event handler — an uncaught exception that bypassed `Promise.allSettled` and took down the whole run, including parallel pipelines. Streamed stdout and stderr are now kept in a bounded rolling tail (default 64KiB, configurable per provider via `maxOutputTailChars`). Live output to `onLine` is unaffected.
- 73e9e7c: Add `"xhigh"` to the `ClaudeCodeOptions.effort` union to match the Claude CLI's `--effort` levels.
- 746e0ca: Add resume support for the Codex agent provider and move session storage behind provider-owned session stores.

  The per-provider session transfer is now owned by the provider's `sessionStorage.transfer` (ADR 0012). The free `transferSession` export is removed from the public API — agent providers apply their own format-specific `cwd` rewriting internally.

- 2318bb4: Add a `devices` option to the Docker and Podman sandbox providers that maps to `--device` flags, exposing host devices to the container (e.g. `/dev/kvm`). Each entry is a full device spec in `host[:container[:permissions]]` form; when omitted, no `--device` flags are added. SELinux `--security-opt` handling is intentionally out of scope and left to the user.
- c878b14: Add a `cpus` option to the Docker and Podman sandbox providers that maps to the `--cpus` flag on `docker run` / `podman run`, limiting the CPU resources available to the container. Accepts fractional values (e.g. `1.5`); when omitted, the container is left unconstrained.
- b233f40: Expose more sandbox lifecycle timeouts via the `Timeouts` interface. In addition to `copyToWorktreeMs`, you can now override `gitSetupMs` (in-sandbox git setup commands, default 10 000 ms), `commitCollectionMs` (collecting the run's commits, default 30 000 ms), and `mergeToHostMs` (merging a temp branch back to the host branch, default 30 000 ms). These are accepted anywhere `timeouts` already is — `run()`, `createSandbox()`, `interactive()`, and `createWorktree()`. Unset keys keep their defaults.
- 702c761: Fix `sandcastle init` ignoring the selected sandbox provider in the generated main file. Choosing Podman now rewrites the `docker` import and `docker()` call sites to `podman`, instead of always scaffolding `docker`.
- 18ae734: Expand the generated `.env.example` comment for `GH_TOKEN` (GitHub Issues backlog manager) to link the fine-grained token creation page and list the required repository permissions: Issues (Read and write) and Metadata (Read).
- 15d70ef: Add a `groups` option to the Docker and Podman sandbox providers that maps to `--group-add` flags, granting the container user supplementary group membership (e.g. for a bind-mounted Docker socket). Accepts group names or numeric GIDs; when omitted, no `--group-add` flags are added.
- cd5fd13: Fix `sandcastle docker build-image` / `podman build-image` failing on macOS hosts. The generated Dockerfile now aligns the agent UID/GID with `groupmod -o` / `usermod -o` (`--non-unique`), so a host GID that collides with a reserved GID in `node:22-bookworm` (notably macOS's primary group `staff` = GID 20, occupied by `dialout`) no longer aborts the build with `GID '20' already exists`. Existing scaffolds need to re-run `sandcastle init` or add `-o` to the `groupmod`/`usermod` line by hand.
- f1d5ddc: Fix worktree management on Windows by normalizing path separators. `git worktree list` reports paths with forward slashes even on Windows, while `node:path.join` uses backslashes — so `create()` would misclassify a reusable managed worktree as an external one and throw "already checked out", and `pruneStale()` would treat every active worktree as orphaned and delete it out from under running sandboxes. Path comparisons now normalize separators before matching.
- bca035e: Add an `agent` option to `opencode()`, mapping to OpenCode's own `--agent` flag (e.g. `opencode("model", { agent: "build" })`). It selects a named agent/mode inside OpenCode for both headless (`run`) and interactive invocations, and is distinct from Sandcastle's `--agent` provider selector.
- 1e23181: Fix dropped OpenCode output. The print command now passes `--format json` so OpenCode emits the structured event stream the parser consumes — previously it emitted plain text, so the parser received nothing and live output, tool calls, and the session ID were all dropped. `--dangerously-skip-permissions` is now passed in the sandbox so runs no longer hang on permission prompts. `parseStreamLine` surfaces assistant text and the final result from `text` events, tool calls from `tool_use` events (`bash`, `webfetch`, `task`, with a JSON fallback for other tools, gated on the completed status), the session ID from `step_start`, and error messages from `error` events.
- a3f1c04: Fix orphaned worktrees when sandbox start fails (e.g. a missing Docker image). `run()`, `createSandbox()`, and `interactive()` now remove the freshly-created worktree if any setup step after worktree creation fails, instead of leaving it behind to require a manual `git worktree remove --force`. Covers all three worktree-creating branch strategies for bind-mount, isolated, and no-sandbox providers.
- 0b74ab6: Raise the GitHub Issues backlog manager's list command to `--limit 100` so the parallel planner sees the full backlog instead of `gh`'s default 30, preventing foundation issues from being silently truncated out of the dependency graph.
- fbad1a4: Retry transient git setup exec failures during `withSandboxLifecycle`. Under heavy parallelism the `git config` / `git rev-parse` commands run at sandbox start could fail with exit 126 (`cannot exec`) or 137 (killed) from a momentary container exec race rather than a real git error. These are now retried (each attempt still bounded by the existing per-command timeout); genuine non-transient git failures and hangs still fail fast. `ExecError` also gains an optional `exitCode` field carrying the failing command's exit code.
- 8aee234: Add a `--sandbox` flag to `sandcastle init` to select the sandbox provider (`docker` or `podman`) non-interactively, mirroring `--agent`.
- 87285a7: Fix `syncOut` deleting the entire `.sandcastle` directory after a successful sync. Cleanup of temporary patch artifacts removed the whole `.sandcastle` directory once `patches/` was empty, wiping tracked files (e.g. `Dockerfile`, config) from the synced worktree. It now removes only the `patches/` directory.

## 0.5.12

### Patch Changes

- 581dc80: `StructuredOutputError` now carries `sessionId` and `sessionFilePath` from the run that produced the failed output, so callers can resume that session with feedback to re-emit corrected output instead of repeating the work.

## 0.5.11

### Patch Changes

- 5ac972a: Bump default Claude Code model from `claude-opus-4-6` to `claude-opus-4-7`.
- 7cefd7c: Allow `noSandbox()` in `run()` and `createSandbox()`. Previously it was only accepted by `interactive()`. Use this when running Sandcastle from inside an already-isolated environment (containerized CI, VM, sandbox host) and you want the agent to operate directly on the host without a nested container.

## 0.5.10

### Patch Changes

- 95d63a4: Apply `:z` SELinux label by default on Docker bind mounts, matching the existing Podman behavior. Adds `selinuxLabel` option to `DockerOptions` (`"z"` | `"Z"` | `false`, default `"z"`). Extracts shared `formatVolumeMount` from Podman provider into `src/mountUtils.ts` so both providers use the same volume-mount formatter.
- 9bf43df: Auto-create parent directories for file-target bind mounts under `/home/agent`. When a user mount targets a single file whose sandbox-side parent directory may not exist in the image (e.g. `/home/agent/.codex/auth.json`), both Docker and Podman providers now run `mkdir -p` + `chown` on the parent at container start. File mounts whose parent is outside `/home/agent` fail at config time with a clear error and remediation guidance.
- adbb3cc: Add `variant` option to the `opencode` agent provider for controlling reasoning effort via opencode's `--variant` CLI flag.

## 0.5.9

### Patch Changes

- 1b742cb: Replace hardcoded "GitHub issues" language in simple-loop and sequential-reviewer templates with backlog-agnostic wording so scaffolded projects read correctly regardless of the chosen backlog manager.
- a85d6c0: Add Docker UID alignment via build-arg and pre-flight diagnostic. Dockerfile templates now accept `AGENT_UID`/`AGENT_GID` build-args (default 1000) and `sandcastle docker build-image` defaults them to the host UID/GID. The Docker provider gains `containerUid`/`containerGid` options and a pre-flight `docker image inspect` check that catches UID mismatches before container start. See ADR-0014.
- 856e6b7: fix: unescape `\n`, `\r`, `\t`, and `\\` in double-quoted `.env` values to match standard dotenv semantics
- 77590d0: fix: sequential-reviewer template uses createSandbox so implementer and reviewer share a branch

  The sequential-reviewer template previously used `merge-to-head` for the implementer, which merged the temp branch into HEAD and deleted it. The reviewer then tried to create a worktree for the host branch (e.g. `main`), which was already checked out — causing a git worktree conflict.

  Restructured to use `createSandbox()` with an explicit named branch, so both the implementer and reviewer run in the same sandbox on the same branch. This matches the pattern used by the parallel-planner-with-review template.

- c9f8348: Fix Docker mount failures on Windows hosts by switching from `-v host:sandbox` to `--mount type=bind,source=...,target=...` format (avoiding colon ambiguity with drive letters), and adding missing `patchGitMountsForWindows` calls in `createSandbox` and `createSandboxFromWorktree` code paths.
- 0fd2e74: Add structured output support: `Output.object({ tag, schema })` and `Output.string({ tag })` extract typed, validated payloads from agent stdout. Adds `output` option to `RunOptions` with overloaded return type, `StructuredOutputError` for extraction failures, and entry-time validation for `maxIterations === 1` and tag-in-prompt checks.

## 0.5.8

### Patch Changes

- 7400ead: Add a short hint to the `parallel-planner` and `parallel-planner-with-review` plan prompts noting that the issues list is already filtered, so the planner agent is less likely to requery and pick up issues outside the configured filter.
- 21b6442: Fix Windows hosts emitting backslash separators for in-container paths during session capture/resume and `copyPaths`. `sandboxSessionStore`, `defaultSessionPathsLayer`, and `startSandbox`'s `copyPaths` now use POSIX joins for paths that target the Linux container, so `docker cp` / `podman cp` no longer reject them on Windows.

## 0.5.7

### Patch Changes

- 904ad82: Fix `PromptError: Prompt argument "{{TASK_ID}}" has no matching value in promptArgs` thrown on every iteration of the `simple-loop`, `sequential-reviewer`, and `parallel-planner*` merge flows after `sandcastle init`. The `VIEW_TASK_COMMAND` and `CLOSE_TASK_COMMAND` registry values used to embed `{{TASK_ID}}`, which got baked into prompts whose runtime promptArgs do not include `TASK_ID`. They now use a plain `<ID>` placeholder for the agent to fill in from surrounding context.

## 0.5.6

### Patch Changes

- 54b5111: Add `timeouts.copyToWorktreeMs` option to override the host-to-worktree copy timeout (default: 60 000 ms).
- d8484ca: Surface fallback `cp -R` failures from `copyToWorktree` as a typed `CopyToWorktreeError` instead of silently swallowing them
- b6cc84f: Fix `WorktreeManager.pruneStale` deleting active worktrees when `.sandcastle` (or any ancestor of the repo directory) is a symlink. `git worktree list` returns canonicalized paths, so the un-canonicalized prefix never matched the active set and parallel `createSandbox()` calls would wipe each other's worktrees mid-run, surfacing as `spawn /bin/sh ENOENT`.
- 26920ca: Fix `branchStrategy.baseBranch` being silently dropped when calling `sandcastle.run()` with a worktree-based sandbox. New branches now correctly fork from the requested `baseBranch` instead of the host's HEAD.
- bbb0f39: Fix `encodeProjectPath` to handle Windows paths by replacing backslashes with hyphens and stripping drive-letter colons, producing a valid single directory-name component on Windows.
- b2123e4: Add optional `timeoutMs` field to hook objects, allowing per-hook timeout overrides with fallback to the default 60s
- a658fcc: Update Quick Start install command to recommend `--save-dev` and note that Sandcastle is a dev/CI tool
- 425b77e: Use APFS clonefile (`cp -cR`) on macOS for copy-to-worktree instead of GNU `--reflink=auto`, giving Mac users instant copy-on-write on APFS volumes

## 0.5.5

### Patch Changes

- e868d2d: Fix `createWorktree` failing with "already exists" when reusing a preserved mid-rebase worktree. Collision detection now also matches by target path, covering the detached-HEAD state during an in-progress rebase.

## 0.5.4

### Patch Changes

- 9c8516d: Surface agent error details in `AgentError` when stderr is empty. Error events emitted to stdout by Codex and Pi, plus OpenCode's result text, are now parsed and included in the error message instead of being dropped.
- b2cc893: Show context window size per iteration in the run summary. Each iteration with usage data emits a `Context window: NNNk` line (tokens rounded up to the nearest 1000) in both terminal and log-to-file mode.
- 2843c1b: Support `baseBranch` when creating sandboxes, so new branches can be forked from a specified ref. Available both on `createSandbox` and in the named branch strategy.
- d860e84: Fix Beads Dockerfile build failure on arm64 hosts (e.g. Apple Silicon). The image now builds on both amd64 and arm64.
- fdd9b9e: Fix built-in review prompt templates so they respect the configured source branch instead of always diffing against `main`.
- cfbeb67: Fix parallel-planner-with-review template to capture reviewer result and merge commits from both implementer and reviewer runs
- eb03260: Fix transient worktree creation failure when `branch.autoSetupMerge` or `push.autoSetupRemote` is enabled globally
- 4032e64: Inline prompts (`prompt: "..."`) are now passed to the agent literally — no `{{KEY}}` substitution, no `` !`command` `` expansion, no built-in `{{SOURCE_BRANCH}}` / `{{TARGET_BRANCH}}` injection. Fixes #453: callers that build inline prompts from arbitrary content (issue bodies, PR descriptions) no longer fail when that content happens to contain `{{...}}`. Passing `promptArgs` alongside an inline prompt is now an error; use `promptFile` to opt into template behavior.
- 6bc4d74: Fix `PromptPreprocessor` executing `` !`...` `` patterns that arrive via `promptArgs` substitution. Argument values are now treated as inert data: only shell blocks written in the raw template are executed. Previously, any caller passing text through `promptArgs` (issue titles, bodies, docs excerpts, etc.) could hit spurious command execution — or, with untrusted inputs, remote shell execution — because the preprocessor scanned the fully-assembled prompt after substitution.
- 359907e: Add `onAgentStreamEvent` option to `logging` in log-to-file mode. The callback receives each `text` chunk and `toolCall` emitted by the agent, with the iteration number and a timestamp, so callers can forward the agent's output stream to an external observability system. Errors thrown by the callback are swallowed so a broken forwarder cannot kill the run.
- ce1bf1b: Support tilde expansion in `sandboxPath` for Docker and Podman mount configs.

  Users can now write `sandboxPath: "~/.npm"` and it expands to `/home/agent/.npm` inside the sandbox. The expansion uses the provider's declared `sandboxHomedir` (`"/home/agent"` for Docker and Podman). Using `~` in `sandboxPath` with a provider that has no `sandboxHomedir` throws a descriptive error at mount resolution time.

## 0.5.3

### Patch Changes

- 2e7147b: Show commit-aware sync logs only for isolated sandboxes. Displays "Syncing N commit(s) to host" when commits exist or "No commits to sync out" when there are none, instead of the generic "Syncing changes to host" message. Bind-mount providers no longer show sync logs since sync-out only applies to isolated sandboxes.
- b0d5400: Fix git worktree mounts broken on Windows hosts (issue #410). On Windows, the parent `.git` directory is now mounted at a deterministic POSIX path inside the sandbox, and the worktree's `.git` file is patched with a corrected `gitdir:` path that resolves inside the Linux container.

## 0.5.2

### Patch Changes

- 1c71374: Add AbortSignal support for cancelling runs and interactive sessions. Pass `signal` to `run()`, `interactive()`, `Sandbox.run()`, `Sandbox.interactive()`, or any Worktree equivalent. Aborting kills the in-flight agent subprocess; handles remain usable for subsequent calls. Lifecycle hooks (`host.onWorktreeReady`, `host.onSandboxReady`, `sandbox.onSandboxReady`) are also cancelled when the signal fires.
- 148905b: Expose per-iteration token usage on `IterationResult` via a new `usage?: IterationUsage` field. Returns raw token counts (`inputTokens`, `cacheCreationInputTokens`, `cacheReadInputTokens`, `outputTokens`) for Claude Code runs. Non-Claude agent providers return `undefined`.
- 95ef2bd: Fix Codex agent provider not logging output during runs.
- 6ca70c1: Fix session resume failing with `docker cp (in) failed` / `podman cp (in) failed` when the sandbox's project directory didn't yet exist.
- 8d4e8ef: Fix Windows paths breaking Docker/Podman volume mounts. Backslashes in host paths and Windows-style sandbox paths are now normalized before reaching the container runtime.
- a971e1e: Faster sandbox startup — remove the recursive `chown` that ran on every Docker and Podman container start. Add `containerUid`/`containerGid` options to the Podman provider for controlling in-container ownership.
- 49c461e: Fix duplicate command entries appearing in the task log. Each command now appears once (with its token count).
- a2dff20: Remove `throwOnDuplicateWorktree` option; worktrees are now always reused — clean worktrees log a message, dirty worktrees log a warning.
- 51d668c: Fix runs failing when prompts exceed 128 KB on Linux. Prompts are now delivered via stdin instead of command-line arguments, avoiding the `execve(2)` argument size limit.
- 308a1f6: `Worktree.run()` now accepts `resumeSession` to resume a prior Claude Code session by ID, matching the existing support on top-level `run()`.

## 0.5.1

### Patch Changes

- ba6121e: Add a `cwd` option to `createSandbox()`, `createWorktree()`, `run()`, and `interactive()`. When provided, `cwd` replaces `process.cwd()` as the host repo directory used for worktrees, `.sandcastle/.env`, logs, patches, and git operations, letting you drive Sandcastle from outside the target repo. Relative paths resolve against `process.cwd()`; absolute paths pass through. A `CwdError` is raised when the path does not exist or is not a directory.
- f872268: Fix session capture, which always failed with "Could not find the file". Sandcastle was looking for session JSONLs under a `sessions/` subdirectory that Claude Code does not actually use.

## 0.5.0

### Minor Changes

- 800e743: Restructure hooks API to group by execution location (`host` vs `sandbox`). The old flat `hooks: { onSandboxReady }` shape is replaced with `hooks: { host?: { onWorktreeReady?, onSandboxReady? }, sandbox?: { onSandboxReady? } }`. Host hooks run on the developer's machine; sandbox hooks run inside the container. Breaking change (pre-1.0).

### Patch Changes

- 4515aa9: Add `copyFileIn` and `copyFileOut` methods to `BindMountSandboxHandle` for moving individual files between the host and the sandbox. Docker uses `docker cp`, Podman uses `podman cp`, and the new `testBindMount()` provider uses a plain filesystem copy.
- 3aa9d9a: Fix Podman sandbox failing on macOS when host UID differs from 1000 by chowning /home/agent to the host UID:GID after container start, matching Docker provider behavior.
- 0a84413: **Breaking:** Replace `RunResult.iterationsRun` with `RunResult.iterations: IterationResult[]`. Each `IterationResult` carries an optional `sessionId` extracted from Claude Code's stream-json init line. Consumers needing the iteration count should read `iterations.length`. Non-Claude agent providers produce `sessionId: undefined`. The same change applies to `OrchestrateResult`, `SandboxRunResult`, and `WorktreeRunResult`.
- 85eb071: Add session capture and resume for Claude Code:
  - **Capture:** after each iteration, the agent's session is saved to the host at `~/.claude/projects/<encoded>/sessions/<id>.jsonl` so it can be replayed or inspected locally with Claude Code's usual tooling. Adds `captureSessions` option to `claudeCode()` (default `true`) and `sessionFilePath` to `IterationResult`.
  - **Resume:** adds `resumeSession` option to `run()` for continuing a prior Claude Code conversation in a new sandbox run. Incompatible with `maxIterations > 1`.
  - Exposes the underlying `SessionStore` interface and `transferSession` helper for users who want to move sessions between the host and a sandbox directly.

## 0.4.8

### Patch Changes

- c8cfcc6: Add timeout to the isolated provider `copyPaths` loop in `startSandbox`. The entire copy loop is now wrapped with `withTimeout` (120s), producing a `CopyToWorktreeTimeoutError` on expiry, consistent with the per-step timeout pattern used elsewhere in the sandbox lifecycle.
- bab11e9: Add `network` option to Docker and Podman sandbox providers for custom container networking
- a2c580f: Make Dockerfile generation aware of the selected backlog manager. When "beads" is chosen, the Dockerfile installs beads CLI tools instead of GitHub CLI.
- a2fd5ad: Generate `.env.example` dynamically during `sandcastle init` based on selected agent and backlog manager instead of copying a static file from the template directory.
- 20741fe: Fix parallel-planner templates to use {{CLOSE_TASK_COMMAND}} placeholder instead of hardcoded "close the issue" language, and replace "GitHub issue" with backlog-agnostic wording
- b7880ec: Make `prompt`/`promptFile` optional in `interactive()` — when neither is provided, the agent TUI launches with no initial prompt (the full prompt pipeline is skipped).
- aea1131: Add per-step timeouts across the sandbox lifecycle. Every lifecycle step is now wrapped with `Effect.timeoutFail` via a `withTimeout` utility, producing a step-specific tagged error on expiry. Breaking: `TimeoutError` renamed to `AgentIdleTimeoutError` with `timeoutMs` field replacing `idleTimeoutSeconds`.
- c261079: Support relative paths in MountConfig for bind-mount sandbox providers. `hostPath` relative paths resolve from `process.cwd()`, and `sandboxPath` relative paths resolve from the sandbox repo directory.
- d13acc3: Remove unnecessary `copyToWorktree` and `branchStrategy` from planner and merger agents in parallel planner templates. These lightweight agents (maxIterations: 1) now default to head mode, avoiding the overhead of copying node_modules into worktrees.
- 0f8a99a: Remove semaphore concurrency limiter from parallel-planner-with-review template. Issue pipelines now run concurrently via Promise.allSettled without a concurrency cap, matching the parallel-planner template.
- bf23e83: Rename workspace terminology back to worktree across the codebase. All public API types and functions renamed from `Workspace*` to `Worktree*` (e.g. `createWorktree()`, `Worktree`, `WorktreeBranchStrategy`). `copyToWorkspace` renamed to `copyToWorktree`. `sandboxWorkspacePath` renamed to `sandboxRepoPath` and `SANDBOX_WORKSPACE_DIR` to `SANDBOX_REPO_DIR` for sandbox-internal paths. Source files renamed accordingly (`WorktreeManager.ts`, `CopyToWorktree.ts`, `createWorktree.ts`).

## 0.4.7

### Patch Changes

- 6d0c1fb: Make `sandbox` optional in `InteractiveOptions`, defaulting to `noSandbox()`

## 0.4.6

### Patch Changes

- fdeccd4: Change agent provider `buildPrintCommand` and `buildInteractiveArgs` to accept an options object `{ prompt, dangerouslySkipPermissions }` instead of a bare prompt string. The `claudeCode()` factory now conditionally includes `--dangerously-skip-permissions` based on the boolean.
- f413493: Add backlog manager selection to `sandcastle init` (GitHub Issues or Beads). All templates use placeholders (`{{LIST_TASKS_COMMAND}}`, `{{VIEW_TASK_COMMAND}}`, `{{CLOSE_TASK_COMMAND}}`) replaced at scaffold time with the correct commands for the chosen manager. Parallel-planner uses `{ id: string }` instead of `{ number: number }` in plan JSON, `TASK_ID` instead of `ISSUE_NUMBER` in prompt args, and raw IDs in log output. Selecting Beads skips the "Create Sandcastle label" step.
- 0e2e5fe: Fix `sandcastle init` to strip `--label Sandcastle` from scaffolded prompt files when user declines label creation
- f413493: Add `interactive()` API for launching interactive agent sessions inside sandboxes, replacing the old `interactive` CLI command. Includes the `sandbox.interactive()` method on `createSandbox()`, full prompt preprocessing (promptFile, shell expressions, argument substitution), all three branch strategies, `onSandboxReady` hooks, `copyToWorkspace` for worktree providers, env resolution, and `interactiveExec` on Docker and Podman providers. ClackDisplay now shows intro/summary and progress (creating worktree, copying files, starting sandbox, syncing, merging, commit collection) for interactive sessions.
- 29d224d: Add interactive arg collection for missing prompt arguments. When `interactive()` encounters `{{KEY}}` placeholders with no matching prompt argument, it prompts the user at the terminal via `@clack/prompts` text input. Built-in args (`SOURCE_BRANCH`, `TARGET_BRANCH`) are excluded from prompting. `run()` behavior is unchanged.
- 83a86f6: Add no-sandbox provider for interactive mode. `noSandbox()` runs the agent directly on the host with no container isolation — only accepted by `interactive()`, not `run()` or `createSandbox()`. The agent does not receive `--dangerously-skip-permissions`, so the user manages permissions themselves. Import from `@ai-hero/sandcastle/sandboxes/no-sandbox`.
- f413493: Fix Podman integration: rootless mode support with `--userns=keep-id` flag (configurable via `userns` option), pre-flight image existence check, Podman Machine detection on macOS/Windows, 5s timeout on signal handler cleanup, correct `:ro,z` syntax for SELinux-labeled readonly bind mounts, and `interactiveExec` for interactive agent sessions via `podman exec -it`.
- 0cde1a2: Add PodmanLifecycle module and `sandcastle podman build-image` / `sandcastle podman remove-image` CLI commands, mirroring the existing Docker CLI commands for Podman users.
- 530a8af: Fix Podman container crashes: rename base image's `node` user (UID 1000) to `agent` instead of creating a new user, so `--userns=keep-id` maps to the correct home directory owner. Override entrypoint in `podman run` to avoid double-sleep when the image already defines `ENTRYPOINT ["sleep", "infinity"]`.
- 8bcb78e: Add post-agent logging to withSandboxLifecycle for syncing, merging, and commit collection phases
- 1844288: Rename `copyToSandbox` option to `copyToWorkspace` across the public API (`run()`, `interactive()`, `createSandbox()`) and rename internal module `CopyToSandbox.ts` to `CopyToWorkspace.ts`. This aligns with the formalized distinction between "sandbox" (isolation boundary) and "workspace" (directory where the agent runs). No behavior changes.
- 35feb6f: Add sandbox provider selection (Docker / Podman) to `sandcastle init`. Selecting Podman writes `Containerfile` instead of `Dockerfile` and uses Podman-specific build commands.
- c54e389: Show per-command estimated token counts in the "Expanding shell expressions" taskLog after shell expressions resolve

## 0.4.5

### Patch Changes

- e84ffe3: Add a Codex `effort` option that forwards `model_reasoning_effort` to Codex for exec and interactive runs.

## 0.4.4

### Patch Changes

- 98d22da: Add `applyToHost` lifecycle callback to `SandboxInfo` so isolated providers can sync changes to the host worktree before host-side git operations. Fix `baseHead` recording to use the host worktree instead of the sandbox, ensuring correct commit collection after `syncOut` creates new SHAs via `format-patch`/`am`.
- be40c63: `createSandbox()` now uses the shared `startSandbox` helper, adding support for isolated sandbox providers (e.g. Vercel, Daytona). Each `run()` call syncs commits back to the host worktree via `applyToHost`.
- 0d393c9: Write SandboxError messages to the log file when run() fails in file-logging mode
- c0a4db3: Isolated sandbox providers now create worktrees, matching the bind-mount lifecycle. This enables proper branch strategy support (merge-to-head and named branches) and failure-mode worktree preservation for isolated providers.
- 973ed21: Run onSandboxReady hooks and shell expressions in parallel for faster environment setup
- 4f99506: Allow optional whitespace inside prompt argument placeholders so that both `{{ARG}}` and `{{ ARG }}` resolve identically

## 0.4.3

### Patch Changes

- e3fd351: Add `sudo` option to hook commands and `exec()` interface for running commands with elevated privileges inside sandboxes
- a30acb3: Strip matching surrounding quotes from .env file values so that `KEY="value"` and `KEY='value'` are parsed as `value` instead of including literal quote characters
- f1fdd4f: Log files now append between runs instead of overwriting. Each run writes a `--- Run started: <ISO timestamp> ---` delimiter header, preserving logs from previous runs of the same branch+agent combination.

## 0.4.2

### Patch Changes

- cd2a219: Fix templates crashing with "copyToSandbox is not supported with head branch strategy" by adding explicit `branchStrategy: { type: "merge-to-head" }` to all template `run()` calls that use `copyToSandbox`.
- 2cafddd: Use sandbox provider's `workspacePath` instead of hardcoded `/home/agent/workspace` for sandbox-side commands, fixing Vercel sandbox support where the workspace is at `/vercel/sandbox/workspace`.

## 0.4.1

### Patch Changes

- 0bb95e2: Add CODING_STANDARDS.md to reviewer-based templates (sequential-reviewer, parallel-planner-with-review) so the reviewer agent has concrete standards to enforce during code review.
- bb444af: Add optional `mounts` config to `docker()` and `podman()` providers for mounting host directories (e.g. package manager caches) into sandbox containers. Each mount supports `hostPath` (with `~` expansion), `sandboxPath`, and optional `readonly` flag. Throws a clear error if a host path does not exist.
- 16315da: Add Daytona isolated sandbox provider (`@ai-hero/sandcastle/sandboxes/daytona`)
- a8e7d72: Add OpenCode as a built-in agent provider. The `opencode()` factory returns an `AgentProvider` that invokes `opencode run` with raw stdout passthrough (no JSON stream parsing). Includes CLI registry entry, init scaffold with Dockerfile template, and documentation.
- 9d6dfba: Add `parallel-planner-with-review` template that combines parallel execution with per-branch code review using `createSandbox`. Also fix `maxIterations` defaults: sequential-reviewer reviewer 10→1, parallel-planner merger 10→1.
- 859f2f5: Add Podman sandbox provider (`sandcastle/sandboxes/podman`) as a bind-mount provider mirroring Docker's behavior with SELinux label support
- d917d69: Allow sandbox providers and agent providers to accept `env: Record<string, string>` at construction time. Provider env is merged with the `.sandcastle/.env` resolver output at launch, with provider values taking precedence. Agent and sandbox provider env must not have overlapping keys.
- 6192024: Add `throwOnDuplicateWorktree` option to `RunOptions` and `CreateSandboxOptions`. When set to `false`, a worktree collision reuses the existing worktree instead of failing. Defaults to `true` (current behavior).
- 22ec222: Add Vercel isolated sandbox provider (`sandcastle/sandboxes/vercel`) using `@vercel/sandbox` SDK
- 0d08a33: Buffer Pi provider text deltas before display to prevent one-word-per-line terminal output in stdout mode
- 448c9da: Support directories in `copyIn` for isolated sandbox providers and rename `copyOut` to `copyFileOut`
- c30f690: Derive CLI version from package.json instead of hardcoding it.
- 6e7738d: Fix sequential-reviewer template: replace broken prompt argument placeholders with self-contained issue selection and closure logic matching the simple-loop pattern
- a43cfe4: Merge `exec` and `execStreaming` into a single `exec` method with an optional `onLine` callback in options.

  **Breaking change (pre-1.0):** The `execStreaming` method has been removed from `BindMountSandboxHandle`, `IsolatedSandboxHandle`, and `SandboxService`. Use `exec(command, { onLine: (line) => ... })` instead.

  **Migration:** Replace `handle.execStreaming(cmd, onLine, { cwd })` with `handle.exec(cmd, { onLine, cwd })`.

- d1b75e4: Move `branchStrategy` from sandbox provider config to `run()` options. Branch strategy is now specified as an optional field on `RunOptions` instead of on provider factory functions like `docker()`. When omitted, defaults to `{ type: "head" }` for bind-mount providers and `{ type: "merge-to-head" }` for isolated providers. Using `{ type: "head" }` with an isolated provider now throws a clear runtime error.
- 8265b88: Remove Docker-specific language from JSDoc comments on provider-agnostic APIs
- 90c017d: Reset idle timer on any stdout line from the sandbox, not just parsed structured events. This prevents false idle timeouts for providers that emit non-JSON output (e.g. TUI-based agents).

## 0.4.0

### Minor Changes

- 40a756f: Replace `worktree` config with `branchStrategy` on the sandbox provider. Define `BranchStrategy` types (`head`, `merge-to-head`, `branch`) and wire them into bind-mount and isolated providers. `IsolatedSandboxProvider` exposes `branchStrategy` (defaulting to `{ type: "merge-to-head" }`), `testIsolated()` accepts a `branchStrategy` option, and TypeScript prevents `{ type: "head" }` on isolated providers at compile time. The deprecated `worktree` field on `RunOptions` and the `WorktreeMode` type have been removed. README documentation, code examples, the "How it works" section, and option tables have been updated to use `branchStrategy` terminology throughout.

### Patch Changes

- 6a16d69: Make chownInContainer non-fatal so sandbox startup doesn't crash when chown -R fails on macOS VirtioFS read-only bind mounts
- 105f1ef: Fix pi parser to handle current pi-mono JSON stream format
- 7bf0961: Remove TokenUsage feature from all providers and orchestrator. The TokenUsage interface, extractUsage helper, formatUsageRows function, and usage summary display have been deleted. ParsedStreamEvent's result variant no longer carries a usage field.
- c8df3a1: Point users to #191 for using Claude subscription instead of an API key in .env.example, README, and init CLI output

## 0.3.0

### Minor Changes

- 5b04e73: ### Breaking changes
  - `sandbox` is now a required option on `run()` and `createSandbox()`
  - `imageName` removed from top-level `RunOptions` and `CreateSandboxOptions` — image configuration now lives inside the sandbox provider (e.g. `docker({ imageName })`)
  - `docker()` factory is exported exclusively from `@ai-hero/sandcastle/sandboxes/docker`
  - `sandcastle build-image` and `sandcastle remove-image` are now `sandcastle docker build-image` and `sandcastle docker remove-image`

  ### New features
  - Pluggable sandbox provider abstraction with bind-mount and isolated provider types
  - `createBindMountSandboxProvider` and `createIsolatedSandboxProvider` factories
  - Filesystem-based test isolated provider
  - Git bundle sync-in for isolated providers
  - `copyToSandbox` support for isolated providers via `copyIn` after sync-in
  - Git format-patch/am sync-out for committed changes
  - Git diff/apply sync-out for uncommitted changes
  - Untracked file extraction via `copyOut` back to the host
  - Artifact persistence and recovery for failed sync-out (patches saved to `.sandcastle/patches/<timestamp>/`)

## 0.2.4

### Patch Changes

- 4d79ab9: Add optional `effort` parameter to `claudeCode()` for controlling Claude Code's reasoning effort level (`low`, `medium`, `high`, `max`)

## 0.2.3

### Patch Changes

- 01846be: Fix Docker sandbox failing when run from a git worktree. When `.git` is a worktree file (not a directory), also mount the parent repository's `.git` directory so git can resolve the repository inside the container.

## 0.2.2

### Patch Changes

- 008e539: Use `.mts` extension for scaffolded main file to fix ESM resolution in projects without `"type": "module"` in package.json. When the project's package.json has `"type": "module"`, the file is scaffolded as `main.ts` instead.

## 0.2.1

### Patch Changes

- fc62054: Fixed npm global install permission error in PI and Codex agent Dockerfiles by running `npm install -g` as root before switching to the `agent` user.

## 0.2.0

### Minor Changes

- 674e426: Add `{ mode: 'none' }` worktree variant that bind-mounts the host working directory directly into the sandbox container. No worktree is created, pruned, or cleaned up, and no merge step runs after iterations complete. Commits go directly onto the host's checked-out branch. `copyToSandbox` throws a runtime error with `mode: 'none'`. Both `SOURCE_BRANCH` and `TARGET_BRANCH` built-in prompt arguments resolve to the host's current branch.

### Patch Changes

- 77765bb: Add codex agent provider: `codex(model)` factory, stream parser for Codex CLI's `--json` JSONL output, Dockerfile template, init scaffolding, and CLI support
- 1f2134d: Add pi as a supported agent provider. `pi(model)` factory function is exported from `@ai-hero/sandcastle`. Pi's `--mode json` JSONL output is parsed correctly (message_update, tool_execution_start, agent_end events). `sandcastle init --agent pi` scaffolds a working setup with pi's Dockerfile and correct `main.ts`. `sandcastle interactive --agent pi` launches an interactive pi session.
- 3aff5f5: Refactor AgentProvider to runtime-only factory pattern. `run()` now requires `agent: claudeCode("model")` instead of `model: "..."`. The `claudeCode` factory and `AgentProvider` type are now exported from the package. Removed: `getAgentProvider`, `parseStreamJsonLine`, `formatToolCall`, `DEFAULT_MODEL` from public API.
- 75b4400: Bump default idle timeout from 5 minutes to 10 minutes to reduce spurious TimeoutError failures during long agent operations
- c62b429: Wire CLI interactive command for multi-agent support. The `interactive` command now accepts `--agent` and `--model` flags, uses the provider's `buildInteractiveArgs()` for docker exec, and displays the provider name in status messages.
- b1dd427: Add `createSandbox()` programmatic API for reusable sandboxes across multiple `run()` calls
- 54e76e0: Decouple init scaffolding from runtime providers. `envManifest` and `dockerfileTemplate` removed from `AgentProvider` interface. `sandcastle init` now has `--agent` and `--model` flags with interactive agent selection. Dockerfile templates owned by init's internal registry. Each template carries a static `.env.example` file copied as-is during scaffold. Scaffolded `main.ts` is rewritten with the selected agent factory and model.
- f35fa48: Log periodic idle warnings every minute of agent inactivity
- fabf0f7: Use run name instead of agent name in worktree and branch naming. When a `name` is provided to `run()`, worktree directories and temp branches now include the run name (e.g. `sandcastle/<name>/<timestamp>`) instead of the agent provider name. Renamed `sanitizeAgentName` to `sanitizeName`.
- cce183a: Replace top-level `branch` option on `RunOptions` with a `worktree` discriminated union that explicitly models two workspace modes: `{ mode: 'temp-branch' }` (default) and `{ mode: 'branch', branch: string }`. This is a breaking change — the old `branch` field is removed.

## 0.1.8

### Patch Changes

- 783b4cd: Base worktree cleanup on uncommitted changes rather than run success/failure.

  Previously, worktrees were always preserved on failure and always removed on success. Now the decision is based on whether the worktree has uncommitted changes (unstaged modifications, staged changes, or untracked files):
  - Success + clean worktree: remove silently (same as before)
  - Success + dirty worktree: preserve and print "uncommitted changes" message
  - Failure + clean worktree: remove and print "no uncommitted changes" message
  - Failure + dirty worktree: preserve with current preservation message

  `RunResult` now includes an optional `preservedWorktreePath` field set when a successful run leaves a worktree behind due to uncommitted changes. `TimeoutError.preservedWorktreePath` and `AgentError.preservedWorktreePath` are only set when the worktree is actually preserved (dirty), not on every failure.

## 0.1.7

### Patch Changes

- 5eef716: Inject `{{SOURCE_BRANCH}}` and `{{TARGET_BRANCH}}` as built-in prompt arguments. These are available in any prompt without passing them via `promptArgs`. Passing either key in `promptArgs` now fails with an error.
- 78ef034: Fix sandbox crash on macOS by setting `HOME=/home/agent` in the container environment. Previously, Docker's `--user` flag caused `HOME` to default to `/`, making `git config --global` fail with a permission error on `//.gitconfig`.
- fed9a66: Replace wall-clock timeout with idle-based timeout that resets on each agent output event.
  - Rename `timeoutSeconds` → `idleTimeoutSeconds` in `RunOptions` and `OrchestrateOptions`
  - Change default from 1200s (20 min) to 300s (5 min)
  - Timeout now tracks from last received message (text or tool call), not run start
  - Error message updated to: "Agent idle for N seconds — no output received. Consider increasing the idle timeout with --idle-timeout."

- b16e0e0: Support multiple completion signals via `completionSignal: string | string[]`. The result field `wasCompletionSignalDetected: boolean` is replaced by `completionSignal?: string` — the matched signal string, or `undefined` if none fired.
- 0f48ef8: Preserve worktree on failure (timeout, agent error, SIGINT, SIGTERM)

  When a run session ends in failure, the sandbox (Docker container) is removed but the
  worktree is now preserved on the host. A message is printed with the worktree path and
  manual cleanup instructions. On successful completion, both the sandbox and worktree
  are removed as before.

  `TimeoutError` and `AgentError` now carry an optional `preservedWorktreePath` field
  so programmatic callers can inspect or build on the preserved worktree.

## 0.1.6

### Patch Changes

- 1cd8bdb: Remove single-branch shortcut in parallel-planner template; always use the merge agent

## 0.1.5

### Patch Changes

- 1cd8bdb: Close GitHub issue when single-branch merge is performed directly in parallel-planner template

## 0.1.4

### Patch Changes

- 8e08f7e: Document custom completion signal in the Early termination README section
- 6f9d3be: Fix CLI option tables to show correct default `--image-name` as `sandcastle:<repo-dir-name>` instead of `sandcastle:local`
- 4c94c5f: Fix README incorrectly describing `.sandcastle/prompt.md` as a default for `promptFile`. Neither `prompt` nor `promptFile` has a default — omitting both causes an error. The `.sandcastle/prompt.md` path is a convention scaffolded by `sandcastle init`, not an automatic fallback.
- 0d93587: Include run name in log filename to prevent overwrites in multi-agent workflows. When `name` is passed to `run()`, it is appended to the log filename (e.g. `main-implementer.log` instead of `main.log`).
- 26683b5: Lead the API section with a simple run() example before the full options reference.
- 3e32b7b: Remove `sandcastle interactive` CLI command documentation from README
- 762642e: Remove stale `patches/` entry from scaffolded `.sandcastle/.gitignore`. Nothing in Sandcastle creates a `.sandcastle/patches/` directory — the worktree-based architecture eliminated patch-based sync.

## 0.1.3

### Patch Changes

- 8b43a04: Remove pnpm/corepack from default sandbox Dockerfile template. The base Node.js image already includes npm, so the `corepack enable` step is unnecessary overhead. All init templates now use `npm install` and `npm run` instead of pnpm equivalents.
- 925506d: Replace pnpm with npm in README documentation
- 74b3f3b: Replace pnpm with npm in scaffold templates. All generated prompt files and main.ts hooks now use `npm install` and `npm run` instead of pnpm, consistent with the project's migration to npm.

## 0.1.2

### Patch Changes

- 3ece5cb: Removed unused `mkdir -p /home/agent/repos` from Dockerfile template. The workspace is bind-mounted at `/home/agent/workspace`, so this directory was never used.

## 0.1.1

### Patch Changes

- 0f61f59: Filter issue lists by `Sandcastle` label in all templates. `sandcastle init` now offers to create the label on the repo.

## 0.1.0

### Minor Changes

- a5cff39: Hide `agent` option from public API. The `agent` field has been removed from `RunOptions` and the `--agent` CLI flag has been removed from `init` and `interactive` commands. Agent selection is now hardcoded to `claude-code` internally. The agent provider system remains as an internal implementation detail.

### Patch Changes

- f11fd90: Add JSDoc comments to all public-facing type properties: `RunResult`, `LoggingOption`, and `PromptArgs`.
- 1fc5e32: Add kitchen-sink `run()` example to README with inline JSDoc-style comments on every option. Also updates the `RunOptions` table to remove the hidden `agent` field, fix the `maxIterations` default (1, not 5), fix the `timeoutSeconds` default (1200, not 900), update the `imageName` default, and add the missing `name` and `copyToSandbox` fields. Removes the removed `--agent` flag from the `sandcastle init` and `sandcastle interactive` CLI tables.
- b713226: Migrate from npm to pnpm across the project (issue #168).
  - Added `packageManager: "pnpm@10.7.0"` to `package.json`
  - Generated `pnpm-lock.yaml` (replaces `package-lock.json`)
  - Updated CI and release workflows to use `pnpm/action-setup` and `pnpm` commands
  - Updated all template `main.ts` files to use `pnpm install` in `onSandboxReady` hooks
  - Updated all prompt files (`.sandcastle/` and `src/templates/`) to reference `pnpm run typecheck` and `pnpm run test`
  - Updated `README.md` development and hooks examples to use pnpm
  - Updated `InitService.ts` next-steps text to reference pnpm

- cd429c0: Replace --ff-only with regular merge for worktree merge-back (issue #162)

  When the agent finishes, Sandcastle now uses `git merge` instead of `git merge --ff-only` to integrate the temp branch back into the host branch. This allows users to make commits on the host branch while Sandcastle is running without causing merge-back failures. Fast-forward still happens naturally when the host branch hasn't moved; only the requirement that it _must_ fast-forward is removed.

- db3adec: Show run name instead of provider name in log-to-file summary (issue #160).

  When `name` is passed to `run()`, it now appears as the `Agent` value in the run summary instead of the internal provider name (`claude-code`). When no name is provided the provider name is used as before.

- df9fe6c: Surface tool calls in run logs (issues #163, #164, #165, #166).

  `parseStreamJsonLine` now returns an array of events per line. Assistant messages may produce `text` and/or `tool_call` items. Tool calls are filtered to an allowlist (Bash, WebSearch, WebFetch, Agent) with per-tool arg extraction, and displayed interleaved with agent text output. The Display service gains a `toolCall(name, formattedArgs)` method rendered as a dim-styled step in terminal mode and a plain log line in log-to-file mode.

- dbe5989: Update 'How it works' section in README to describe the worktree-based architecture, replacing the outdated sync-in/sync-out description. Also fix related references to sync-in/sync-out throughout the README.
