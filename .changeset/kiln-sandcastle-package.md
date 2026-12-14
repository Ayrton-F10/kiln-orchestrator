---
"@f10-io/kiln": minor
"@f10-io/sandcastle": minor
---

Split the Sandcastle execution engine into its own package. `@f10-io/sandcastle` now owns `run()`, the agent providers, the sandbox providers, `createSandbox()`, `createWorktree()`, the Jujutsu workspace support, and the `sandcastle` CLI for `init` and image commands. `@f10-io/kiln` keeps orchestration, jobs, the local server, the dashboard, supervision, and the `kiln` CLI, and depends on an exact `@f10-io/sandcastle` version.

Kiln no longer re-exports the Sandcastle engine API or ships the `sandcastle` binary. Install `@f10-io/sandcastle` for library code that calls `run()` or a sandbox provider. Imports change from `@f10-io/kiln` and `@f10-io/kiln/sandboxes/*` to `@f10-io/sandcastle` and `@f10-io/sandcastle/sandboxes/*`. Scaffolded templates import `@f10-io/sandcastle`. `kiln init` still works through the Kiln CLI, and the Kiln adapter uses only the Sandcastle public API.
