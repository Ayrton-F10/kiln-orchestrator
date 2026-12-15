# Kiln Orchestrator

Kiln Orchestrator (Kiln) is a command-line program and a local server for orchestrating AI coding agents. It turns a task document into a plan of deliverables. It runs each deliverable through implement, review, and fix loops in parallel sandboxes. It then integrates the approved work.

Kiln saves orchestration state in jobs that continue after a restart. The local server runs the jobs. A live dashboard shows progress, phases, diffs, review reports, and issues. Kiln also includes supervision and `kiln doctor`.

## Relationship with Sandcastle

Sandcastle is a standalone execution engine maintained by the upstream project [`mattpocock/sandcastle`](https://github.com/mattpocock/sandcastle). It runs agents in sandboxes, manages branches and worktrees, and provides sandbox providers for Bubblewrap, Seatbelt, Docker, Podman, and cloud environments. Sandcastle does not include orchestration, jobs, the dashboard, or supervision.

Kiln is an orchestration agent for Sandcastle. Kiln uses Sandcastle to run each agent phase in a sandbox. Kiln adds planning, parallel deliverables, review loops, durable jobs, the local server, the dashboard, and supervision. Kiln consumes the upstream `@ai-hero/sandcastle` package for engine behavior. Kiln calls Sandcastle only through the public Sandcastle API and through Kiln-owned wrappers. Kiln does not export the Sandcastle engine API, and it does not ship the `sandcastle` command.

Jujutsu support is a Kiln feature. Kiln owns Jujutsu workspace creation, metadata mounts, change capture, diff capture, integration, and the Jujutsu sandbox lifecycle. The upstream `@ai-hero/sandcastle` package does not provide Jujutsu workspaces.

This repository publishes only `@f10-io/kiln-orchestrator`. It does not publish a package named Sandcastle. The upstream Sandcastle package is independent: it does not depend on Kiln, and it works without Kiln. Install `@ai-hero/sandcastle` directly when your code calls `run()`, a sandbox provider, `createSandbox()`, or `createWorktree()`. See the [upstream Sandcastle documentation](https://www.aihero.dev/sandcastle).

## Install a fixed release

Requirements:

- `git`
- `npm`
- Node.js 22, 24, or 26 and later

Install one exact version of Kiln. The install includes the tested upstream `@ai-hero/sandcastle` dependency.

```bash
npm install --global @f10-io/kiln-orchestrator@<version>
kiln --version
```

Use an exact version for the copy you run every day. The installed copy does not change when you edit this checkout. Do not use `npm link` for that copy.

After you install Kiln, check the project setup and the sandbox connection:

```bash
cd /path/to/your/project
kiln doctor
```

`kiln doctor` checks the agent, the model, the credentials, and the sandbox runtime. It starts a real sandbox and runs the agent inside it.

When npm caches package metadata from just before a new release, the install can fail with `ETARGET`. Retry the install with `--prefer-online`:

```bash
npm install --global @f10-io/kiln-orchestrator@<version> --prefer-online
```

## Use Kiln in a project

Register the project setup once. `kiln init` creates `.sandcastle/` and writes the project configuration. It can also build the sandbox image for a container provider.

```bash
cd /path/to/your/project
kiln init
```

Start an orchestration from a task document. By default, `kiln orchestrate` sends the orchestration to the local server as a job. The job continues when you close the terminal.

```bash
kiln orchestrate task.md
```

Use these commands to manage jobs and inspect the results:

```bash
kiln jobs list
kiln jobs watch <job-id>
kiln jobs abort <job-id>
kiln jobs rerun <job-id>
kiln jobs retry <job-id>
kiln dashboard --port 4747
```

`kiln` also provides `kiln serve`, `kiln docker`, and `kiln podman`. See the [CLI reference](./docs/guide/cli.md) for all options.

## Install for DeepSeek Harness

The dsh Web profile can use one fixed Kiln release. The installer adds the Kiln dashboard plugin and its panel to the profile. `@f10-io/kiln-orchestrator` brings its upstream `@ai-hero/sandcastle` dependency with it. The profile keeps its copy separate from the checkout.

```bash
cd /path/to/kiln
mise exec node@24.22.3 -- npx tsx scripts/install-kiln-in-dsh.ts /path/to/deepseek-harness --package @f10-io/kiln-orchestrator@<version>
```

Do not use `latest` in the profile. To update, run the same command with the new version. See [Install Kiln in DeepSeek Harness](./docs/install-kiln-in-dsh.md) for checkout mode, the launcher, and the launch steps.

## Use Sandcastle as a library

The Sandcastle engine is the upstream `@ai-hero/sandcastle` package. Install it when you write your own runner or sandbox integration:

```bash
npm install --save-dev @ai-hero/sandcastle@0.19.0
```

Import the engine and its sandbox providers from `@ai-hero/sandcastle` and its subpaths:

```typescript
import { run, claudeCode } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";

await run({
  agent: claudeCode("claude-opus-4-8"),
  sandbox: bwrap(),
  promptFile: ".sandcastle/prompt.md",
});
```

The `sandcastle` command belongs to `@ai-hero/sandcastle`. See the [upstream Sandcastle guide](https://www.aihero.dev/sandcastle) for the full engine documentation.

## Work on this repository

```bash
npm install
npm run build
node dist/main.js --version
```

Run the checks before you send a change:

```bash
npm run typecheck
npm run lint
npm test
npm run api:report -- --check
```

The normal test suite does not start real containers. Run the local container tests with Docker and Podman both active:

```bash
npm run test:local
```

The build creates one distribution: `dist/` contains `@f10-io/kiln-orchestrator`, including the `kiln` command, the local server, and the dashboard. The repository does not build or publish a separate Sandcastle package.

The changeset release workflow publishes only `@f10-io/kiln-orchestrator`. See [Releasing](./docs/agents/releasing.md) for the publish process.

## Documentation

The user guide lives in [`docs/guide`](./docs/guide), with every term in the [Glossary](./docs/guide/glossary.md).

- Start: [Getting started](./docs/guide/getting-started.md)
- Concepts: [Core concepts](./docs/guide/core-concepts.md), [Sandbox providers](./docs/guide/sandbox-providers.md), [Branch strategies](./docs/guide/branch-strategies.md), [Agent providers](./docs/guide/agent-providers.md), [Agent sessions](./docs/guide/agent-sessions.md)
- Running: [Prompts](./docs/guide/prompts.md), [Iterations](./docs/guide/iterations.md), [Structured output](./docs/guide/structured-output.md), [Hooks](./docs/guide/hooks.md), [Run logs](./docs/guide/run-logs.md), [Init](./docs/guide/init.md), [Orchestration](./docs/guide/orchestration.md)
- Reference: [`run()` and `createSandbox()`](./docs/guide/run.md), [CLI commands](./docs/guide/cli.md), [Glossary](./docs/guide/glossary.md)

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) for the development setup and the checks.

## Security

Do not report security vulnerabilities in a public issue. See [SECURITY.md](./SECURITY.md).

## License

MIT. See [LICENSE](./LICENSE).
