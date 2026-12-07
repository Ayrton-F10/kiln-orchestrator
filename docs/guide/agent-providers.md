# Agent providers

Sandcastle ships [agent providers](./glossary.md#agent-provider) for Claude Code, Codex, Pi, Copilot, Cursor and OpenCode: `claudeCode()`, `codex()`, `pi()`, `copilot()`, `cursor()` and `opencode()`, all exported from `@ai-hero/sandcastle`. Each takes a model string and, optionally, provider-specific options:

```typescript
import { run, codex } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";

await run({
  agent: codex("gpt-5.4", { effort: "high" }),
  sandbox: docker(),
  prompt: "Fix issue #42 in this repo.",
});
```

## `ClaudeCodeOptions`

The `claudeCode()` factory accepts an optional second argument for provider-specific options:

```typescript
agent: claudeCode("claude-opus-4-8", { effort: "high" });
```

| Option            | Type                                                                                           | Default | Description                                                                                                                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `effort`          | `"low"` \| `"medium"` \| `"high"` \| `"xhigh"` \| `"max"`                                      | —       | Claude Code reasoning effort level (`max` is Opus only)                                                                                                                                             |
| `env`             | `Record<string, string>`                                                                       | `{}`    | Environment variables injected by this agent provider                                                                                                                                               |
| `captureSessions` | `boolean`                                                                                      | `true`  | Capture the [agent](./glossary.md#agent)'s session JSONL to [host](./glossary.md#host) for `claude --resume`                                                                                        |
| `permissionMode`  | `"default"` \| `"acceptEdits"` \| `"plan"` \| `"auto"` \| `"dontAsk"` \| `"bypassPermissions"` | —       | Maps to Claude's `--permission-mode` flag. When set, replaces Sandcastle's default `--dangerously-skip-permissions` on AFK runs. Use `"auto"` for AI-mediated per-tool approve/deny without bypass. |

## `CodexOptions`

The `codex()` factory accepts an optional second argument for provider-specific options:

```typescript
agent: codex("gpt-5.4", { effort: "high" });
```

| Option              | Type                                                      | Default | Description                                                                                                                                                                                                            |
| ------------------- | --------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `effort`            | `"low"` \| `"medium"` \| `"high"` \| `"xhigh"` \| `"max"` | —       | Codex reasoning effort level via `model_reasoning_effort`                                                                                                                                                              |
| `env`               | `Record<string, string>`                                  | `{}`    | Environment variables injected by this agent provider                                                                                                                                                                  |
| `captureSessions`   | `boolean`                                                 | `true`  | Capture Codex rollout JSONL to host for resume                                                                                                                                                                         |
| `approvalsReviewer` | `"user"` \| `"auto_review"`                               | —       | Maps to Codex's `approvals_reviewer` config. When `"auto_review"`, swaps `--dangerously-bypass-approvals-and-sandbox` for `-a on-request -s danger-full-access` so the reviewer agent evaluates each approval request. |

## `PiOptions`

The `pi()` factory accepts an optional second argument for provider-specific options:

```typescript
agent: pi("claude-sonnet-4-6", { thinking: "high" });
```

| Option            | Type                                                                     | Default | Description                                              |
| ----------------- | ------------------------------------------------------------------------ | ------- | -------------------------------------------------------- |
| `thinking`        | `"off"` \| `"minimal"` \| `"low"` \| `"medium"` \| `"high"` \| `"xhigh"` | —       | Pi reasoning effort level via the `--thinking` flag      |
| `env`             | `Record<string, string>`                                                 | `{}`    | Environment variables injected by this agent provider    |
| `captureSessions` | `boolean`                                                                | `true`  | Capture pi session JSONL to host for `pi --session <id>` |

Without `thinking`, Sandcastle passes no `--thinking` flag, and pi uses its own default (`medium`). Some models reject that default. With pi 0.73.1, `anthropic/claude-haiku-5-5` fails with a 400 (`"thinking.type.enabled" is not supported for this model`). For a model like that, pass `{ thinking: "off" }`.

### Pi's custom providers

Pi resolves a `provider/model` id against the catalog in its config dir (`$PI_CODING_AGENT_DIR`, default `~/.pi/agent`): `models.json` names the custom providers and the models they serve. A [sandbox](./glossary.md#sandbox) gets a private home, so pi in it knows none of your providers and reports the model as missing. Sandcastle copies that catalog into the sandbox's pi config dir before the agent runs. The provider's key travels like any other credential: declare it in `.sandcastle/.env` (`TOKENHARBOR_API_KEY=`) and pi resolves the catalog's `$TOKENHARBOR_API_KEY` against the sandbox's environment. Pi's stored logins (`~/.pi/agent/auth.json`) stay on the host.

When a model is missing in a sandbox but works on the host, [`kiln doctor`](./cli.md) names the cause: it checks the catalog, the credential and the sandbox in turn, from the host and from inside a sandbox.

## `OpenCodeOptions`

The `opencode()` factory accepts an optional second argument for provider-specific options:

```typescript
agent: opencode("opencode/big-pickle", { variant: "high" });
```

| Option            | Type                     | Default | Description                                                                                                                                                         |
| ----------------- | ------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `variant`         | `string`                 | —       | Provider-specific reasoning effort variant (`"high"`, `"max"`, and so on)                                                                                          |
| `agent`           | `string`                 | —       | OpenCode agent or mode to run (`--agent`), such as `"build"` or `"plan"`                                                                                            |
| `env`             | `Record<string, string>` | `{}`    | Environment variables injected by this agent provider                                                                                                               |
| `captureSessions` | `boolean`                | `true`  | Capture the OpenCode session to the host, for resume                                                                                                                |
| `standalone`      | `boolean`                | —       | Run a private OpenCode server instead of the shared background service. Defaults to `true` in a native sandbox (`bwrap()`, `seatbelt()`) and `false` on the host |

OpenCode talks to a background service on a fixed port. A native sandbox shares the host's network namespace but not its home, so the host's service keeps that port and the sandbox cannot authenticate to it. Kiln therefore passes `--standalone` in a native sandbox by default. An explicit `standalone` wins. If a managed-service port error still reaches you, it names the sandbox as the cause rather than a port to change on the host.

## Provider `env`

Both **agent providers** and **[sandbox providers](./glossary.md#sandbox-provider)** accept an optional `env: Record<string, string>` in their options. These environment variables are merged with the `.sandcastle/.env` resolver output at launch time:

```typescript
await run({
  agent: claudeCode("claude-opus-4-8", {
    env: { ANTHROPIC_API_KEY: "sk-ant-..." },
  }),
  sandbox: docker({
    env: { DOCKER_SPECIFIC_VAR: "value" },
  }),
  prompt: "Fix issue #42",
});
```

**Merge rules:**

- Provider env (agent + [sandbox](./glossary.md#sandbox)) overrides `.sandcastle/.env` resolver output for shared keys
- Agent provider env and sandbox provider env **must not overlap** — if they share any key, `run()` throws an error
- When `env` is not provided, it defaults to `{}`
- Under `createSandbox()` and `worktree.createSandbox()`, the container starts before any agent is chosen, so each `sandbox.run()` applies its agent's `env` to that run's agent process only. `sandbox.exec()` and hooks don't see it

Environment variables are also resolved automatically from `.sandcastle/.env` and `process.env` — no need to pass them to the API. The required variables depend on the **agent provider** (see `sandcastle init` output for details).

## Related terms

- [Core concepts](./core-concepts.md): the agent
- [Agent sessions](./agent-sessions.md): `captureSessions`, and which providers resume and fork
- [Sandbox providers](./sandbox-providers.md): the sandbox provider's own `env`, and the native sandbox's logins
- [Init](./init.md): choosing an agent during [init](./glossary.md#init)
- [`run()` reference](./run.md#runoptions): the `agent` option
