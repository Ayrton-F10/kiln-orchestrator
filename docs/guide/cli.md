# CLI commands

`@f10-io/kiln-orchestrator` provides the `kiln` CLI. The upstream `@ai-hero/sandcastle` package provides its own `sandcastle` CLI and engine library; see the [upstream Sandcastle documentation](https://www.aihero.dev/sandcastle).

## `kiln init`

```bash
kiln init [directory]
```

Creates or updates the `.sandcastle/` [config directory](./glossary.md#config-directory) and, for an image-based provider, builds the container image. This is the first command you run in a new repo; run it again to add new defaults without overwriting your changes.

See [Init](./init.md) for what [init](./glossary.md#init) asks, checks and writes.

| Option                    | Required | Default                               | Description                                                                                                            |
| ------------------------- | -------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `directory`               | No       | Current directory                     | Folder to initialize                                                                                                   |
| `--image-name`            | No       | `sandcastle:<repo-dir-name>`          | Image name to build, also passed as `imageName` to the scaffolded main file's [sandbox](./glossary.md#sandbox)         |
| `--agent`                 | No       | Config, or asked interactively        | [Agent](./glossary.md#agent) to use (`claude-code`, `pi`, `codex`, `cursor`, `opencode`, `copilot`)                    |
| `--model`                 | No       | Agent's default model                 | Model to use (e.g. `claude-sonnet-4-6`). Defaults to agent's default                                                   |
| `--sandbox`               | No       | Config, or your OS's default provider | [Sandbox provider](./glossary.md#sandbox-provider) to use (`bwrap`, `seatbelt`, `docker`, `podman`)                    |
| `--template`              | No       | Config, or asked interactively        | Template to scaffold (e.g. `blank`, `simple-loop`)                                                                     |
| `--issue-tracker`         | No       | Config, or asked interactively        | [Issue tracker](./glossary.md#issue-tracker) to use (`github-issues`, `linear`, `beads`, `custom`)                     |
| `--create-label`          | No       | Config, or asked interactively        | `true` / `false` — whether to create the `Sandcastle` GitHub label (only with `--issue-tracker github-issues`)         |
| `--build-image`           | No       | Config, or asked interactively        | `true` / `false` — whether to build the sandbox image now (ignored with `--issue-tracker custom` or a native provider) |
| `--install-template-deps` | No       | Config, or asked interactively        | `true` / `false` — whether to install template [host](./glossary.md#host) deps (e.g. `zod` for the planner templates)  |
| `--vcs`                   | No       | Detected repo, else `jj`              | Version control system: `git` or `jj`                                                                                  |
| `--review-agent`          | No       | `pr-agent`                            | Review engine for `kiln orchestrate`: `pr-agent` or `builtin`                                                          |

Without `--sandbox`, init uses your OS's default provider: `bwrap` on Linux and WSL2, `seatbelt` on macOS, `docker` elsewhere. Interactively, init lists your OS's native provider first, preselected and marked "(recommended)". The choice is recorded in `.sandcastle/config.json`, so `kiln orchestrate` and `kiln doctor` use it too.

## `kiln orchestrate <task-file.md>`

Plans one [task](./glossary.md#task) document into parallel deliverables, gives each deliverable an implement → review → fix loop, and integrates the finished work. By default it hands the run to the local Kiln server as a [job](./glossary.md#job): the CLI follows the job's events and exits with its outcome, and the [orchestration](./glossary.md#orchestration) keeps running if the CLI is closed. With `--local` it runs in this process and keeps a live dashboard open until Ctrl+C. It requires an initialized project, so run [init](./glossary.md#init) first. Flags win over `.sandcastle/config.json`, which wins over the defaults: OpenCode and your OS's default provider. It requires a clean working tree in the [host](./glossary.md#host) repo and leaves every [branch](./glossary.md#branch-branch-strategy) on disk when you close the dashboard. The default PR-Agent review writes a patch and `review.md` / `review.json` under `.sandcastle/reviews/<orchestration-id>/`.

| Option             | Required | Default                       | Description                                                                 |
| ------------------ | -------- | ----------------------------- | --------------------------------------------------------------------------- |
| `task-file`        | Yes      | —                             | Markdown task document, or a JSON deliverable with `--direct`               |
| `--direct`         | No       | `false`                       | Read one complete JSON deliverable and skip the planner                     |
| `--bookmark`       | No       | —                             | Bookmark for the integrated revision of one approved Jujutsu task           |
| `--issue`          | No       | —                             | Issue this run implements, linked from the dashboard                        |
| `--agents`         | No       | `4`                           | Maximum number of concurrent [agents](./glossary.md#agent)                  |
| `--agent`          | No       | `opencode`                    | [Agent](./glossary.md#agent) to use for every phase                         |
| `--model`          | No       | Agent's default model         | Model id for the chosen agent                                               |
| `--sandbox`        | No       | Your OS's default provider    | [Sandbox provider](./glossary.md#sandbox-provider) for each phase           |
| `--vcs`            | No       | Auto-detected (`jj` or `git`) | Version control system for the repo                                         |
| `--port`           | No       | Next free port                | Dashboard port                                                              |
| `--max-iterations` | No       | `10`                          | Maximum agent loops per deliverable before the reviewer checks it           |
| `--review-agent`   | No       | `pr-agent`                    | Review engine: `pr-agent` or the legacy `builtin` in-sandbox review         |
| `--local`          | No       | `false`                       | Run in this process with the embedded dashboard instead of the local server |

## `kiln jobs`

Manage the [jobs](./glossary.md#job) the local server owns. These commands talk to the live server for the current workspace and start one when none is running.

```bash
kiln jobs list
kiln jobs watch 4f3c2a1e
kiln jobs abort 4f3c2a1e
```

| Command                 | Description                                                                                     |
| ----------------------- | ----------------------------------------------------------------------------------------------- |
| `kiln jobs list`        | The most recent jobs, newest first, with their state and task.                                  |
| `kiln jobs list --json` | The same list as JSON, for scripts.                                                             |
| `kiln jobs watch [id]`  | Follow one job's events and exit with its outcome; without an id, the newest job still running. |
| `kiln jobs abort <id>`  | Kill the job's worker group and mark it cancelled.                                              |
| `kiln jobs rerun <id>`  | Run a finished job again as a new job with the same task and flags.                             |
| `kiln jobs retry <id>`  | Run a failed or dead-lettered job again as a new attempt of the same job.                       |

`kiln jobs list` takes `--limit <n>` (default 20). `kiln jobs watch` exits non-zero unless the job succeeds, matching `kiln orchestrate`; closing it does not stop the job.

## `kiln dashboard`

Starts the dashboard server on its own and prints the URL to connect to. Unlike `orchestrate`, it does not run any agent: it only serves the live dashboard over the current repository's run history, so you can inspect past and in-flight [orchestrations](./glossary.md#orchestration), or launch new ones from the browser. The server stays up until Ctrl+C.

| Option   | Required | Default                       | Description                         |
| -------- | -------- | ----------------------------- | ----------------------------------- |
| `--port` | No       | Next free port                | Dashboard port                      |
| `--vcs`  | No       | Auto-detected (`jj` or `git`) | Version control system for the repo |
| `--open` | No       | `false`                       | Open the dashboard in your browser  |

## `kiln doctor`

Checks that the agent can reach its model, on the host and inside a sandbox. It reports the project's setup, the credentials it declares, the agent's own model catalog and the sandbox runtime; then it starts a real sandbox on the project directory and asks the agent the same question from inside it. "Works here but fails in the sandbox" becomes a list of named problems, each with its fix.

Every check is one line: what was checked, what was found, and what to do about it. The doctor exits with code 1 when a check fails, so it can gate a pipeline.

| Option        | Required | Default                               | Description                                                 |
| ------------- | -------- | ------------------------------------- | ----------------------------------------------------------- |
| `directory`   | No       | Current directory                     | Directory to check                                          |
| `--agent`     | No       | Config, or `claude-code`              | [Agent](./glossary.md#agent) to check                       |
| `--model`     | No       | Config, or the agent's default        | Model id to check                                           |
| `--sandbox`   | No       | Config, or your OS's default provider | [Sandbox provider](./glossary.md#sandbox-provider) to check |
| `--host-only` | No       | `false`                               | Only run the host checks; don't start a sandbox             |

## `kiln docker build-image`

Rebuilds the Docker image from an existing `.sandcastle/` directory. Use this after modifying the Dockerfile. On Linux/macOS, the build automatically passes `--build-arg AGENT_UID=$(id -u)` and `AGENT_GID=$(id -g)` so the image's `agent` user matches the host UID — this prevents permission errors on image-built files without runtime chown.

| Option         | Required | Default                      | Description                                                                       |
| -------------- | -------- | ---------------------------- | --------------------------------------------------------------------------------- |
| `--image-name` | No       | `sandcastle:<repo-dir-name>` | Docker image name                                                                 |
| `--dockerfile` | No       | —                            | Path to a custom Dockerfile (build context will be the current working directory) |

## `kiln docker remove-image`

Removes the Docker image.

| Option         | Required | Default                      | Description       |
| -------------- | -------- | ---------------------------- | ----------------- |
| `--image-name` | No       | `sandcastle:<repo-dir-name>` | Docker image name |

## `kiln podman build-image`

Builds the Podman image from an existing `.sandcastle/` directory. Use this after modifying the Containerfile.

| Option            | Required | Default                      | Description                                                                          |
| ----------------- | -------- | ---------------------------- | ------------------------------------------------------------------------------------ |
| `--image-name`    | No       | `sandcastle:<repo-dir-name>` | Podman image name                                                                    |
| `--containerfile` | No       | —                            | Path to a custom Containerfile (build context will be the current working directory) |

## `kiln podman remove-image`

Removes the Podman image.

| Option         | Required | Default                      | Description       |
| -------------- | -------- | ---------------------------- | ----------------- |
| `--image-name` | No       | `sandcastle:<repo-dir-name>` | Podman image name |
