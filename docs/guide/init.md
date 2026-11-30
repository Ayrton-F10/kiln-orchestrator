# Init

Run [init](./glossary.md#init) in a new repo, or again in an existing one. It asks for each choice, or takes them all as flags:

```bash
npx @ai-hero/sandcastle init

# Or, non-interactively:
npx @ai-hero/sandcastle init --agent claude-code --sandbox docker \
  --issue-tracker github-issues --template simple-loop \
  --create-label true --build-image true

# Initialize another folder, without changing directory:
npx @ai-hero/sandcastle init ../my-project
```

## What init does

You choose a [sandbox provider](./glossary.md#sandbox-provider) during init. Init lists your OS's native [sandbox](./glossary.md#sandbox) first, preselected and marked "(recommended)": `bwrap` on Linux and WSL2, `seatbelt` on macOS. Docker and Podman follow. On Windows outside WSL2, only Docker and Podman are offered.

Without `--sandbox`, init uses your OS's default provider: `bwrap` on Linux and WSL2, `seatbelt` on macOS, `docker` elsewhere. Init records that choice in `.sandcastle/config.json`, so `sandcastle orchestrate` and `kiln doctor` read it back and fall back to the same default when the project says nothing.

Init also records the package-cache setting: `"packageCaches": true` shares your [host](./glossary.md#host)'s [package caches](./glossary.md#package-cache) with the sandbox, so an install inside it reuses the packages you already downloaded. Set it to `false` to share none, or to a list of host paths to share just those. The scaffolded main file passes the same setting to the sandbox provider, and the provider's own option wins over the config file. See [Sandbox providers](./sandbox-providers.md) for what a shared cache means.

- **A native provider** (`bwrap`, `seatbelt`) writes no Dockerfile and skips the [build-image](./glossary.md#build-image) step. Init checks your [host](./glossary.md#host): it warns, with the exact command to run, when the sandbox tool doesn't work yet (for example `bwrap` isn't installed) or the chosen [agent](./glossary.md#agent)'s CLI isn't on your `PATH`, and still writes the files. With Beads, the main file mounts your `.beads/` at its host path and the agent uses your host's `bd`. With GitHub Issues, put a `GH_TOKEN` in `.sandcastle/.env`, because the sandbox hides your host's `gh` login. With Linear, put a `LINEAR_API_KEY` in `.sandcastle/.env`.
- **Docker** writes a `Dockerfile`; **Podman** writes a `Containerfile` and uses `sandcastle podman build-image` for the build step.

Init detects your host package manager (npm, pnpm, yarn, or bun) from a `packageManager` field or lockfile, defaulting to npm. Templates whose `main` file imports a host dependency — the planner templates import [Zod](https://zod.dev) for their `<plan>` [output schema](./glossary.md#output-schema) — ask you to install it with that package manager when it isn't already in your `package.json`, so the first `npx tsx .sandcastle/main.ts` doesn't fail with `ERR_MODULE_NOT_FOUND`.

Every interactive question has a paired `--flag` so the entire init can run non-interactively (e.g. in CI or a scripted setup). When stdin is not a TTY, init checks every flag it would otherwise ask for before it writes anything, and fails with one error naming all the missing flags rather than wedging on a question or leaving a half-written `.sandcastle/` behind. An existing `.sandcastle/config.json` answers those questions, so re-running init needs no flags.

Creates the following files:

```
.sandcastle/
├── Dockerfile      # Sandbox environment (Docker only; Containerfile for Podman; none for bwrap/seatbelt)
├── main.mts        # Agent entry point (main.ts in an ESM package)
├── prompt.md       # Agent instructions
├── config.json     # The choices orchestrate reads back
├── .env.example    # Token placeholders
└── .gitignore      # Ignores .env, logs/, worktrees/
```

## Re-running init

Init creates what is missing and leaves what is there. Run it again after upgrading to pick up new defaults:

- A missing file is added; an existing `main.mts`, `prompt.md` or Dockerfile is never overwritten.
- `.sandcastle/config.json` keeps every value it already has and gains only the keys it lacks, such as the version control system and review engine added by newer versions.
- `.env.example` and `.gitignore` gain only the keys and lines they do not already have.

To start over from a template's files, remove `.sandcastle/` and run init again. Re-running with a different `--template` adds any missing instruction files the template ships, but does not replace the ones you have.

## Repository and version control

Init records which version control system the project uses. If the folder is already inside a Git or Jujutsu repository, init uses that repository. If there is no repository at all, init creates a colocated Jujutsu repository with `jj git init --colocate`, so `kiln orchestrate` works immediately.

Pass `--vcs jj` or `--vcs git` to choose explicitly. An existing `config.json` value wins over detection unless the flag is given.

Every flag is listed under [`sandcastle init`](./cli.md#sandcastle-init).

## Config directory (`.sandcastle/`)

All per-repo sandbox configuration lives in `.sandcastle/`. Run `sandcastle init` to create it.

## Templates

`sandcastle init` asks you to choose a sandbox provider (your OS's native sandbox, Docker or Podman), an [issue tracker](./glossary.md#issue-tracker) (GitHub Issues, Linear, Beads, or Custom), which is where the agent finds its [tasks](./glossary.md#task): the pieces of work it picks up, one per [iteration](./glossary.md#iteration), and a template, which scaffolds a ready-to-use [prompt](./glossary.md#prompt) and `main.mts` suited to a specific workflow. If your project's `package.json` has `"type": "module"`, the file will be named `main.ts` instead. Choosing **Custom** scaffolds the project in a deliberately broken-until-configured state plus a `.sandcastle/SETUP_ISSUE_TRACKER.md` prompt you feed to your coding agent, which wires up your own tracker by editing the scaffolded files in place. Five templates are available:

| Template                       | Description                                                               |
| ------------------------------ | ------------------------------------------------------------------------- |
| `blank`                        | Bare scaffold — write your own prompt and phases                          |
| `simple-loop`                  | Picks issues one by one and closes them                                   |
| `sequential-reviewer`          | Implements issues one by one, with a code review step after each          |
| `parallel-planner`             | Plans parallelizable issues, executes on separate branches, then merges   |
| `parallel-planner-with-review` | Plans parallelizable issues, executes with per-branch review, then merges |

Select a template during `sandcastle init` when prompted. Re-running init on an existing project does not replace your scaffolded files; remove `.sandcastle/` first to try another template from scratch.

Both parallel planners support selecting Git (default) or Jujutsu through one typed setting, and include `plan --issues <ids>` and `apply <plan-file>` commands for drafting and creating dependent child tasks.

## Template arguments

The scaffold templates contain [template arguments](./glossary.md#template-argument), `{{KEY}}` placeholders that init replaces with your choices as it writes the files: for example, `{{ISSUE_TRACKER_TOOLS}}` in the Dockerfile becomes the setup for the issue tracker you chose. They use the same `{{KEY}}` syntax as [prompt arguments](./prompts.md#prompt-arguments-with-key), but init fills them in once, when it writes the file.

## Custom Dockerfile

The `.sandcastle/Dockerfile` controls the sandbox environment. The default template installs:

- **Node.js 22** (base image)
- **git**, **curl**, **jq** (system dependencies)
- **GitHub CLI** (`gh`)
- **Claude Code CLI**
- A non-root `agent` user (required — Claude runs as this user)

When customizing the Dockerfile, ensure you keep:

- A non-root user (the default `agent` user) for Claude to run as
- `git` (required for commits and branch operations)
- `gh` (required for issue fetching)
- Claude Code CLI installed and on PATH

Add your project-specific dependencies (e.g., language runtimes, build tools) to the Dockerfile as needed.

## Preparing sandboxes for a project

Every project has its own toolchain, dependencies, and build steps. If an agent or a [sandbox hook](./glossary.md#sandbox-hook) has to install project dependencies on every iteration, runs spend much of their time waiting for package managers. Preparing the sandbox environment once during project setup keeps startup fast:

- **Pre-bake project dependencies into the image (Docker and Podman).** In `.sandcastle/Dockerfile` (or `Containerfile`), copy your package manifests and pre-install dependencies during the image build step:

  ```dockerfile
  # Pre-bake project dependencies into the sandbox image
  COPY --chown=agent:agent package.json package-lock.json ./
  RUN npm ci
  ```

  For other languages, copy the equivalent manifests (such as `Cargo.toml`, `pyproject.toml`, or `go.mod`) and download or build dependencies. This ensures that every task starts with dependencies already present in the image.

  Init does this for you: it reads your project's manifests and adds the toolchain installs and the pre-bake steps to the scaffolded image, so a Node project gets its `npm ci`, a Python project its virtualenv and `pip install`, a Rust project its rustup and `cargo fetch`, and a Go project its `go mod download`. Edit the generated file when you need something else.
- **Build the image after setup.** After adding your dependencies or changing `.sandcastle/Dockerfile`, run build-image so the updated image is ready:

  ```bash
  npx @ai-hero/sandcastle docker build-image
  ```

  Use `podman build-image` instead if using Podman.
- **Mount persistent caches.** When the agent adds or upgrades packages, avoid re-downloading them over the network by mounting the host's [package caches](./glossary.md#package-cache) into the container via the `mounts` option in `main.mts`:

  ```typescript
  docker({
    mounts: [
      { hostPath: "~/.npm", sandboxPath: "/home/agent/.npm" },
    ],
  })
  ```
- **Keep file copies lightweight.** In `main.mts`, use `copyToWorktree` only for files that the sandbox genuinely needs copied into each fresh [worktree](./glossary.md#worktree) (such as `.env`). Avoid copying large directories like `node_modules` across worktrees; pre-baking them into the image is much faster.
- **Prepare native sandboxes on the host.** Native sandboxes (`bwrap` on Linux, `seatbelt` on macOS) do not use a container image; they run the tools already installed on your host. Prepare the project by running your package manager install (e.g. `npm install`) on the host, and verify that the agent CLI and `bwrap` are available on your `PATH`.

## Maintaining sandboxes

As your project changes, keep its sandboxes up to date:

- **Rebuild when dependencies change.** When you add dependencies, update lockfiles, or change your build tools, rebuild your sandbox image:

  ```bash
  npx @ai-hero/sandcastle docker build-image
  ```
- **Delete obsolete images.** When you rename your project, switch to native sandboxes, or clean up disk space, remove old container images with [remove-image](./glossary.md#remove-image):

  ```bash
  npx @ai-hero/sandcastle docker remove-image
  ```
- **Re-run init after Sandcastle upgrades.** Running `npx @ai-hero/sandcastle init` again on an existing repo adds any new configuration options to `.sandcastle/config.json` without overwriting your customized `Dockerfile`, `main.mts`, or `.env`.

## Related terms

- [Sandbox providers](./sandbox-providers.md): the providers init offers, and build-image
- [Agent providers](./agent-providers.md): the agents init offers
- [Hooks](./hooks.md): sandbox hooks and [host hooks](./glossary.md#host-hook)
- [Prompts](./prompts.md): the scaffolded `prompt.md`
- [Iterations](./iterations.md): an iteration works on one [task](./glossary.md#task) from the issue tracker
- [CLI commands](./cli.md): every `sandcastle init` flag
