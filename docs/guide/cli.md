# CLI commands

## `sandcastle init`

Scaffolds the `.sandcastle/` [config directory](./glossary.md#config-directory) and, for an image-based provider, builds the container image. This is the first command you run in a new repo.

See [Init](./init.md) for what [init](./glossary.md#init) asks, checks and writes.

| Option                    | Required | Default                      | Description                                                                                                            |
| ------------------------- | -------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `--image-name`            | No       | `sandcastle:<repo-dir-name>` | Image name to build, also passed as `imageName` to the scaffolded main file's [sandbox](./glossary.md#sandbox)         |
| `--agent`                 | No       | Asked interactively          | [Agent](./glossary.md#agent) to use (`claude-code`, `pi`, `codex`, `cursor`, `opencode`, `copilot`)                    |
| `--model`                 | No       | Agent's default model        | Model to use (e.g. `claude-sonnet-4-6`). Defaults to agent's default                                                   |
| `--sandbox`               | No       | Asked interactively          | [Sandbox provider](./glossary.md#sandbox-provider) to use (`bwrap`, `seatbelt`, `docker`, `podman`)                    |
| `--template`              | No       | Asked interactively          | Template to scaffold (e.g. `blank`, `simple-loop`)                                                                     |
| `--issue-tracker`         | No       | Asked interactively          | [Issue tracker](./glossary.md#issue-tracker) to use (`github-issues`, `beads`, `custom`)                               |
| `--create-label`          | No       | Asked interactively          | `true` / `false` — whether to create the `Sandcastle` GitHub label (only with `--issue-tracker github-issues`)         |
| `--build-image`           | No       | Asked interactively          | `true` / `false` — whether to build the sandbox image now (ignored with `--issue-tracker custom` or a native provider) |
| `--install-template-deps` | No       | Asked interactively          | `true` / `false` — whether to install template [host](./glossary.md#host) deps (e.g. `zod` for the planner templates)  |

## `sandcastle orchestrate <task-file.md>`

Plans one [task](./glossary.md#task) document into parallel deliverables, gives each deliverable an implement → review → fix loop, integrates the finished work, and keeps a live dashboard open until Ctrl+C. Flags win over `.sandcastle/config.json` (written by [init](./glossary.md#init)), which wins over the defaults: OpenCode and Bubblewrap. It requires a clean working tree in the [host](./glossary.md#host) repo and leaves every [branch](./glossary.md#branch-branch-strategy) on disk when you close the dashboard. The default PR-Agent review writes a patch and `review.md` / `review.json` under `.sandcastle/reviews/<orchestration-id>/`.

| Option             | Required | Default                       | Description                                                        |
| ------------------ | -------- | ----------------------------- | ------------------------------------------------------------------ |
| `task-file.md`     | Yes      | —                             | Markdown document describing the work to orchestrate               |
| `--agents`         | No       | `4`                           | Maximum number of concurrent [agents](./glossary.md#agent)         |
| `--agent`          | No       | `opencode`                    | [Agent](./glossary.md#agent) to use for every phase                 |
| `--model`          | No       | Agent's default model         | Model id for the chosen agent                                      |
| `--sandbox`        | No       | `bwrap`                       | [Sandbox provider](./glossary.md#sandbox-provider) for each phase  |
| `--vcs`            | No       | Auto-detected (`jj` or `git`) | Version control system for the repo                                |
| `--port`           | No       | Next free port                | Dashboard port                                                     |
| `--max-iterations` | No       | `10`                          | Maximum agent loops per deliverable before the reviewer checks it  |
| `--review-agent`   | No       | `pr-agent`                    | Review engine: `pr-agent` or the legacy `builtin` in-sandbox review |

## `sandcastle dashboard`

Starts the dashboard server on its own and prints the URL to connect to. Unlike `orchestrate`, it does not run any agent: it only serves the live dashboard over the current repository's run history, so you can inspect past and in-flight [orchestrations](./glossary.md#orchestration), or launch new ones from the browser. The server stays up until Ctrl+C.

| Option | Required | Default                      | Description                                               |
| ------ | -------- | ---------------------------- | --------------------------------------------------------- |
| `--port` | No     | Next free port               | Dashboard port                                            |
| `--vcs`  | No     | Auto-detected (`jj` or `git`) | Version control system for the repo                       |
| `--open` | No     | `false`                      | Open the dashboard in your browser                        |

## `sandcastle docker build-image`

Rebuilds the Docker image from an existing `.sandcastle/` directory. Use this after modifying the Dockerfile. On Linux/macOS, the build automatically passes `--build-arg AGENT_UID=$(id -u)` and `AGENT_GID=$(id -g)` so the image's `agent` user matches the host UID — this prevents permission errors on image-built files without runtime chown.

| Option         | Required | Default                      | Description                                                                       |
| -------------- | -------- | ---------------------------- | --------------------------------------------------------------------------------- |
| `--image-name` | No       | `sandcastle:<repo-dir-name>` | Docker image name                                                                 |
| `--dockerfile` | No       | —                            | Path to a custom Dockerfile (build context will be the current working directory) |

## `sandcastle docker remove-image`

Removes the Docker image.

| Option         | Required | Default                      | Description       |
| -------------- | -------- | ---------------------------- | ----------------- |
| `--image-name` | No       | `sandcastle:<repo-dir-name>` | Docker image name |

## `sandcastle podman build-image`

Builds the Podman image from an existing `.sandcastle/` directory. Use this after modifying the Containerfile.

| Option            | Required | Default                      | Description                                                                          |
| ----------------- | -------- | ---------------------------- | ------------------------------------------------------------------------------------ |
| `--image-name`    | No       | `sandcastle:<repo-dir-name>` | Podman image name                                                                    |
| `--containerfile` | No       | —                            | Path to a custom Containerfile (build context will be the current working directory) |

## `sandcastle podman remove-image`

Removes the Podman image.

| Option         | Required | Default                      | Description       |
| -------------- | -------- | ---------------------------- | ----------------- |
| `--image-name` | No       | `sandcastle:<repo-dir-name>` | Podman image name |
