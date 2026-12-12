# Decoupling Kiln from Sandcastle

## Problem and proposed approach

Kiln's orchestration and supervision should evolve independently while continuing
to use Sandcastle's agent, sandbox, and execution capabilities. The proposed
direction is for `@f10-io/kiln` to be the standalone package in the existing
Kiln repository, depending on the published `@ai-hero/sandcastle` package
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
- Publish Kiln as `@f10-io/kiln`, consuming the published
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
   - Define the smallest supported Sandcastle interface Kiln needs, centered
     on running work, reporting events, and integrating its dashboard/job
     supervisor.
   - Do not expose Sandcastle's internal Effect entry points, mutable
     registries, or SQLite schema as a shortcut. Prefer promise-based
     operations and stable event/persistence contracts.
   - Prefer upstream public extension points or contributions over private
     imports, duplicated Sandcastle implementations, or a long-lived adapter.
   - Keep Sandcastle names and contracts intact; put Kiln policy and UX in
     Kiln-owned modules.

3. **Create and validate the Sandcastle seam**
   - Add any missing stable public hooks to Sandcastle, with focused tests and
     documentation, and submit/coordinate those changes upstream.
   - Establish a version of Sandcastle that Kiln can consume without private
     imports. Do not start the package cutover while required upstream
     contracts are unresolved.

4. **Separate package ownership**
   - Change the existing Kiln repository's package identity to
     `@f10-io/kiln`, with its own exports, `kiln` executable, release workflow,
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
- The likely Sandcastle contribution should be a narrow public dashboard
  integration contract (custom routes plus persistence/lifecycle hooks) and a
  supported orchestration invocation/event contract. Exact types should be
  designed with upstream rather than exporting private implementation modules.
- The local checkout package version was `0.15.0`, while npm reported
  `@ai-hero/sandcastle@0.19.0`. Cutover should target a released package
  version that contains the agreed public contracts, not assume the local
  fork's version is the dependency version.
- The exact treatment of shared dashboard components, jj support, and
  provider-specific additions must be resolved during the dependency inventory.
- `@f10-io/kiln` was not published when this plan was prepared. npm scope
  ownership and publishing access will need to be configured during execution.

This is a staged public-contract change. Removing Kiln entry points from the
Sandcastle package is a breaking change and requires coordinating the Sandcastle
and Kiln releases.
