# Decoupling Kiln from Sandcastle

> The package and repository are now `@f10-io/kiln-orchestrator` and
> `Ayrton-F10/kiln-orchestrator`. This record uses the earlier names.

## Problem and proposed approach

Kiln's orchestration and supervision should evolve independently while continuing
to use Sandcastle's agent, sandbox, and execution capabilities. The proposed
direction is for `@f10-io/kiln-orchestrator` to be the standalone package in the
existing Kiln repository, depending on the published `@ai-hero/sandcastle` package
through supported public interfaces, rather than maintaining a combined
Sandcastle fork/package.

The current checkout is already the standalone GitHub repository
`Ayrton-F10/kiln`. Its `sandcastle-jj` remote is a fork of
`mattpocock/sandcastle`. The package in this checkout is still named
`@ai-hero/sandcastle`; `src/kiln/` is present, and Kiln modules reach into
Sandcastle internals. That makes this primarily a package/code-ownership
separation in the existing Kiln repository, not necessarily a new GitHub repo.

## Agreed direction

- Keep `Ayrton-F10/kiln` as the Kiln repository; do not create another GitHub
  repository.
- Publish Kiln as `@f10-io/kiln-orchestrator`, consuming the published
  `@ai-hero/sandcastle` package.
- Kiln owns its orchestration policy, local server, jobs, retries, supervision,
  and `kiln` CLI. Sandcastle owns the reusable run, agent, and sandbox
  execution engine.
- Remove Kiln entry points from the Sandcastle distribution as soon as the
  standalone Kiln package is released; do not maintain a transition period.

## Proposed stages

1. **Set package and contract policy**
   - Use the agreed ownership, dependency, and immediate cutover policy above.
   - Treat removal of Kiln entry points from the Sandcastle package as a
     breaking change and coordinate it with the standalone Kiln release.

2. **Inventory and design the seam**
   - Map Kiln imports and runtime assumptions against Sandcastle's public
     exports. Current coupling includes run/orchestration helpers, dashboard
     state and routes, event types, and agent/sandbox facilities.
   - Keep Sandcastle's interface focused on reusable execution: `run()`,
     agent and sandbox providers, and the direct run/iteration callbacks
     Kiln already consumes.
   - Move Kiln's orchestration policy, dashboard, job APIs, persistence,
     supervision, and CLI into the Kiln package. Do not make Kiln's dashboard
     routes or SQLite schema a Sandcastle public contract.
   - Replace Kiln's imports of Sandcastle internals with imports from the
     published `@ai-hero/sandcastle` package. If a capability is missing from
     its public interface, propose a narrow upstream addition rather than
     copying that Sandcastle implementation into Kiln.
   - Keep Sandcastle names and contracts intact; put Kiln policy and UX in
     Kiln-owned modules.

3. **Create and validate the Sandcastle seam**
   - Check the current published package's public declarations against every
     Sandcastle capability the extracted Kiln package uses.
   - Add and coordinate upstream public API changes only for genuine gaps;
     do not expose internal dashboard, registry, Effect, or persistence
     implementation details.
   - Establish a version of Sandcastle that Kiln can consume without private
     imports. Do not start the package cutover while required upstream
     contracts are unresolved.

4. **Separate package ownership**
   - Change the existing Kiln repository's package identity to
     `@f10-io/kiln-orchestrator`, with its own exports, `kiln` executable, release
     workflow,
     and changesets.
   - Depend on the chosen Sandcastle package for shared agent/sandbox/run
     behavior; keep the local server, durable jobs, deterministic supervisor,
     Kiln orchestration policy, and failure supervision in Kiln.
   - Replace internal Sandcastle imports with public imports through a narrow
     Kiln-owned adapter; retain observable behavior and add package-level
     integration tests.

5. **Cut over and retire the combined distribution**
   - Release standalone Kiln and remove Kiln-owned exports and the `kiln`
     binary from the Sandcastle distribution in the same cutover, with no
     legacy compatibility period.
   - Update install/migration docs, repository/package metadata, CI, release
     automation, and examples to identify the two packages and their roles.
   - Verify Kiln against the selected Sandcastle version, then run the
     repository's typecheck, test suite, and required agent/sandbox
     verification.

## Findings and remaining decisions

- At the time this plan was written, published
  `@ai-hero/sandcastle@0.19.0` exported its root module and sandbox-provider
  subpaths, with only the `sandcastle` binary. It did not publish the dashboard
  server extension, dashboard persistence, or orchestration worker APIs Kiln
  currently imports privately.
- The local Kiln implementation had about 66 cross-tree imports from 26 files
  under `src/kiln/`. The most consequential seams are:
  - orchestration execution and state validation in
    `OrchestrateServiceRun.ts`, `OrchestrateService.ts`, and
    `OrchestrateServicePrepare.ts`;
  - hosting Kiln's authenticated routes alongside the dashboard, currently
    through `dashboard/server.ts`'s internal `startDashboardEffect` and
    `DashboardStartExtras`;
  - dashboard route/context/registry types and durable persistence types used
    by job ingest, UI, and SQLite store integration.
- **Correction after inspecting the API report:** the local
  `api-report/index.api.md` already includes `run()`, `RunObserver`,
  `SandboxProvisioner`, and their related public types. The earlier suggestion
  that Kiln needs a new Sandcastle orchestration invocation API was premature.
  Inspection of the published `@ai-hero/sandcastle@0.19.0` declaration archive
  confirms that `RunObserver` and `SandboxProvisioner` are not in its public
  declarations, and it has no dashboard/server API. The local fork has added
  these extensions, so a standalone Kiln cannot yet depend on the published
  package for the live run-observation and provisioning hooks it uses.
  Treat orchestration and dashboard as Kiln-owned implementation to extract;
  add Sandcastle API only for those specific missing capabilities. In
  particular, do not port Kiln's dashboard into Sandcastle just to avoid
  extracting its current private imports.
- The local checkout package version was `0.15.0`, while npm reported
  `@ai-hero/sandcastle@0.19.0`. Cutover should target a released package
  version that contains the agreed public contracts, not assume the local
  fork's version is the dependency version.
- The exact treatment of shared jj support and provider-specific additions
  must be resolved during the dependency inventory.
- `@f10-io/kiln-orchestrator` was not published when this plan was prepared. npm
  scope
  ownership and publishing access will need to be configured during execution.
- **Dependency gate (verified 2026-12-12).** The published
  `@ai-hero/sandcastle@0.19.0`, and its `1.0.0-v1-next` channel, has no
  Jujutsu support at all: no `vcs` option, no `jjCommandRunner`, no workspace
  or change fields on `RunResult`, and no `JjWorkspaceManager`. Those are
  fork-only additions, and `src/jjWorkspaceCore.ts` creates workspaces with
  `--no-colocate`, so the published package's git-only `createSandbox()` cannot
  own them. Kiln orchestration defaults to `vcs: "jj"` for undetected repos
  (`src/orchestrate/config.ts`) and documents Jujutsu mode, so this — not the
  two hooks — is the actual cutover blocker.
- The two hooks are **not** must-preserve contracts on their own. `0.19.0`
  publicly exposes `createSandbox()` (returning a `Sandbox` with `run`,
  `exec`, `close`, `worktreePath`, `branch`), `SandboxHooks`, `copyToWorktree`,
  and `logging.onAgentStreamEvent`. That is enough to stream live agent output
  (already the dashboard bridge's path in `src/dashboard/tracker.ts`), to write
  pi's catalog with `Sandbox.exec(..., { stdin })` between `createSandbox()`
  and the first `sandbox.run()`, and to capture the Git or Jujutsu diff at the
  Kiln-controlled call boundary. `RunObserver` and `SandboxProvisioner` only add
  per-iteration diff callbacks and a generic setup hook; neither is required by
  Kiln's only setup use (`src/kiln/provision/pi/agentSandboxConfig.ts`).
- **Decision (2026-12-12):** depend on a published fork (for example
  `@ai-hero/sandcastle`) that keeps Jujutsu. Both hooks are retired instead of
  being carried into that contract; upstream jj support remains a possible
  later path.

This is a staged public-contract change. Removing Kiln entry points from the
Sandcastle package is a breaking change and requires coordinating the Sandcastle
and Kiln releases.

## Implementation progress

- The first extraction slice is the deterministic, source-agnostic supervision
  core. It now lives in a private `@f10-io/kiln-supervision` workspace package
  with an explicit public entry point and its own build/typecheck configuration.
- Sandcastle's live dashboard adapter remains in `src/kiln/supervision/live.ts`
  and now imports only the Kiln package contract for supervision types.
- The offline supervisor, orchestration adapter, and retry/stand-down policy
  consume the workspace package rather than importing its source files.
- The offline supervisor CLI and its host-model and persisted-state adapters
  now live in the workspace package. The root `supervise` script and its tests
  point at that package-owned CLI.
- The package remains private and the root package identity remains
  `@ai-hero/sandcastle`; the published 0.19.0 package is not yet a sufficient
  dependency for Kiln's live observation/provisioning hooks.
- The root Sandcastle package name, exports, and CLI remain unchanged. The
  workspace package stays private until the remaining CLI/server/dashboard
  ownership and published Sandcastle contract are resolved.
- **Decision (2026-12-12):** the dependency is a published fork, not upstream
  `@ai-hero/sandcastle`. Upstream has no Jujutsu support at all, and jj is a
  documented Kiln feature, so Kiln will consume a published fork (for example
  `@ai-hero/sandcastle`) that keeps jj. Upstream jj support remains a possible
  later path.
- Both non-upstream hooks are retired. `RunObserver` and `SandboxProvisioner`
  are gone from the public API: live agent output already flows through the
  public `logging.onAgentStreamEvent`, pi's catalog is prepared internally at
  the sandbox boundary (`prepareAgentConfigInSandbox`), and per-iteration diff
  capture is a direct `captureRunDiff` option rather than an observer. The
  `observers`, `extensions`, and `piProvisioner` exports are removed, so the
  published fork needs only jj plus the direct callbacks Kiln already owns.
- Verified after the retirement: a real pi agent on
  `pi("tokenharbor/deepseek-v4.1-flash-1017")` in a bwrap sandbox via `run()`
  produced the requested file and completed, with a CLEAN ledger. Pi's cheapest
  Anthropic model has no key on this machine, so the Token Harbor model was the
  available real-agent combination.
- This is a foundation, not the package cutover: orchestration, dashboard,
  jobs, and CLI are still part of the combined Sandcastle package.

## Published identity and fixed installs

- **Decision (2026-12-14):** the combined package publishes as
  `@f10-io/kiln-orchestrator`. The private supervision workspace is now
  `@f10-io/kiln-supervision`, and the dsh panel is
  `@f10-io/kiln-dsh-panel`. The panel ships inside the package at
  `dist/dsh-panel`, so one release serves the CLI, the library and the dsh
  plugin.
- This is the approved fork-breaking rename. Upstream-owned identifiers
  changed: the package name and import specifier, the dsh plugin names, the
  panel package name, the dsh profile rows, the launcher paths, and the
  template imports. The alternative, a GitHub Release tarball under the
  upstream name, keeps the diff smaller but does not give a registry package.
- The dsh installer now takes `--package <spec>` for a fixed release or
  `--checkout` for a local build. The published mode downloads the archive,
  extracts the panel, and removes the legacy `@ai-hero` packages from the
  profile. The launcher no longer installs or builds Kiln by itself;
  `KILN_DEV=1` starts the checkout build instead.
- The global `kiln` command is no longer a symlink to the checkout. It is a
  real install of the packed release archive. A local build cannot change it.
- The release workflow publishes with `NPM_TOKEN` and provenance. Publication
  still needs the `@f10-io` npm scope and an automation token or a trusted
  publisher. The repository has no npm login, so the first registry publish is
  a manual step.
- A fixed archive of the current checkout is installed globally and in the
  local dsh profile. The next release should replace that archive with the
  exact published version.
- The local publish path is `npm run publish:kiln`. Without flags, it runs
  the preflight only. With `--publish --yes`, it runs typecheck, the unit
  tests, the local Docker/Podman tests, the build, the npm publish, the
  registry check, and the global and dsh installs. It refuses a dirty tree,
  an already published version, and pending changesets unless
  `--allow-pending-changesets` is set.

## Sandcastle package cutover (2026-12-14)

- Added `@ai-hero/sandcastle` as a workspace package at `packages/sandcastle`
  with its own engine-only exports, sandbox subpaths, `sandcastle` binary, and
  publication metadata. It builds the reusable run, agent, sandbox, Jujutsu,
  scaffolding, and image helpers from the shared source tree.
- `@f10-io/kiln-orchestrator` now pins `@ai-hero/sandcastle` at the exact same
  version. Its
  tsup build externalizes the engine package, and its root entry exports only
  Kiln's orchestration, dashboard, issue-tracker, and server discovery APIs.
  Kiln no longer ships the sandbox subpaths or the `sandcastle` binary.
- All Kiln execution, Git/Jujutsu, environment, init, image, and host-tool
  calls now go through the narrow Kiln adapter `src/kiln/sandcastle.ts` over
  the Sandcastle public API. The adapter exposes queued promise calls as the
  Effect values Kiln composes. Sandcastle's public types stay Effect-free.
- Kiln keeps its own CLI display, error handler, terminal cleanup, and version
  module, so its CLI presentation is no longer an engine import.
- The engine public contract gained narrow additions: the Jujutsu command and
  workspace API, host git and VCS helpers, environment helpers, init
  scaffolding helpers, image helpers, the sandbox session helper, and public
  error shapes. `CreateSandboxOptions` now publicly carries the retained
  orchestration workspace, and `shellEscape` is public.
- `run()` and the sandbox helpers were verified in an isolated world through
  `@ai-hero/sandcastle` with opencode and bwrap: the proof file was committed
  as `KILN-VERIFY-OK`, and the ledger was clean. The Kiln CLI also started
  from the world's installed package and printed its help.
- The publish script now checks and publishes `@ai-hero/sandcastle` before
  `@f10-io/kiln-orchestrator`, and verifies both registry versions.

## Corrected ownership (2026-12-14 implementation)

The package split is corrected to keep Sandcastle upstream and to keep Jujutsu in Kiln:

- This repository publishes only `@f10-io/kiln-orchestrator`. It does not publish a package named `@f10-io/sandcastle`.
- `@f10-io/kiln-orchestrator` declares the upstream `@ai-hero/sandcastle` package in `dependencies` and imports its public API through the adapter `src/kiln/sandcastle.ts`.
- Jujutsu support is a permanent Kiln feature. The Jujutsu modules live under `src/kiln/jj/`, the VCS selection lives at `src/kiln/vcs.ts`, and the fork helpers live under `src/kiln/engine/`.
- Kiln does not send the Jujutsu integration upstream. Upstream v1 removes host-side repository and VCS management, and the maintainer closed PR #548 on 2026-11-02.
- Migrate PR #113 to the corrected single-package cutover before merge. Keep the extraction work and remove the separate Sandcastle publication path.
- The published `0.15.0` versions of `@f10-io/kiln-orchestrator` and
  `@f10-io/sandcastle` are removed from npm or deprecated. The next Kiln release
  uses the next version after the changesets.
- Upstream `@ai-hero/sandcastle@0.19.0` does not expose a custom workspace seam, per-iteration diff capture, or the fork's host behavior fixes. Kiln therefore keeps a private compatibility engine inside the package for execution. It has no package manifest, no `bin`, and no npm export. Kiln calls upstream public APIs where they are compatible and never imports upstream private files. Remove or reduce this compatibility layer when upstream provides a public seam.
