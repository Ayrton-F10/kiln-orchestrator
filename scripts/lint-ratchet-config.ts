// The reviewed exceptions to the lint ratchet. Everything not named here is
// either clean or debt in scripts/lint-baseline.json. Changing this file
// widens the straitjacket, so it needs a reason a reviewer agrees with.

export interface Exemption {
  readonly files: readonly string[];
  readonly rules: readonly string[];
  readonly why: string;
}

/** Effect is run only here. Mirrors the first override in .oxlintrc.json. */
export const ENTRY_POINTS: readonly string[] = [
  "src/main.ts",
  "src/sandcastle-main.ts",
  "src/sandcastle/*.ts",
  "src/run.ts",
  "src/interactive.ts",
  "src/createSandbox.ts",
  "src/createWorktree.ts",
  "src/sandboxes/*.ts",
];

/** Mirrors the second override in .oxlintrc.json. */
export const TEST_FILES: readonly string[] = [
  "**/*.test.ts",
  "tests/**/*.ts",
  "src/testSetup.ts",
  "src/testSandbox.ts",
];

/** Mirrors the third override in .oxlintrc.json: one-shot tooling scripts. */
export const TOOLING_SCRIPTS: readonly string[] = [
  "scripts/**",
  ".sandcastle/**",
];

/** Mirrors the fourth override in .oxlintrc.json: the package source. */
export const SOURCE_FILES: readonly string[] = [
  "src/**",
  "packages/kiln/src/**",
];

/** Mirrors the fifth override in .oxlintrc.json: the init templates. */
export const TEMPLATE_FILES: readonly string[] = ["src/templates/**"];

/**
 * The end-to-end tests: the only place a new test may go. Mirrors the `e2e`
 * project in vitest.config.ts. A test file anywhere else, outside
 * TOOLING_TESTS, counts as `ratchet/test-outside-tests` in
 * scripts/test-baseline.json.
 */
export const E2E_TESTS: readonly string[] = ["tests/**/*.test.ts"];

/**
 * The local tests: end-to-end tests that need real Docker and Podman, so they
 * stay out of `npm test` and CI. Inside E2E_TESTS (same rules, same public-API
 * boundary), but the `e2e` project excludes them; vitest.local.config.ts runs
 * them (`npm run test:local`), before a release. See docs/agents/releasing.md.
 */
export const LOCAL_TESTS: readonly string[] = ["tests/local/**/*.test.ts"];

/**
 * Tests of the repo's own tooling, not of the package. Mirrors the `tooling`
 * project in vitest.config.ts; out of scope for the move to tests/.
 */
export const TOOLING_TESTS: readonly string[] = [
  "scripts/**/*.test.ts",
  ".sandcastle/**/*.test.ts",
];

/**
 * The dashboard UI tests. They need jsdom and the Vite alias, so they stay
 * under src/ instead of moving to tests/. Mirrors the `dashboard-ui` vitest
 * project in vitest.config.ts.
 */
export const DASHBOARD_UI_TESTS: readonly string[] = [
  "src/dashboard/ui/src/**/*.test.ts",
];

/**
 * Effect diagnostics that do not apply where they are reported. The language
 * service has no per-file config, so these live here. `"*"` exempts every
 * Effect diagnostic.
 */
export const EFFECT_EXEMPTIONS: readonly Exemption[] = [
  {
    files: ENTRY_POINTS,
    rules: ["asyncFunction", "strictEffectProvide"],
    why: "the public API is promise-based and provides the layers",
  },
  {
    files: TEST_FILES,
    rules: [
      "asyncFunction",
      "strictEffectProvide",
      "nodeBuiltinImport",
      "newPromise",
      "preferSchemaOverJson",
      "processEnv",
      "processEnvInEffect",
      "globalConsole",
      "globalConsoleInEffect",
      "globalDate",
      "globalDateInEffect",
      "globalRandom",
      "globalRandomInEffect",
      "globalTimers",
      "globalTimersInEffect",
    ],
    why: "vitest tests are async functions that set up the world directly",
  },
  {
    files: ["src/templates/**/*"],
    rules: ["*"],
    why: "templates are scripts users scaffold and run, and they do not use Effect",
  },
  {
    files: ["src/sandboxes/**/*"],
    rules: ["newPromise"],
    why: "sandbox providers wrap Node child processes and SDK callbacks in promises",
  },
  {
    files: ["src/dashboard/registry.ts"],
    rules: ["globalDate", "globalTimers", "globalConsole"],
    why: "dashboard state persistence reads and writes JSON with timestamps",
  },
  {
    files: ["src/dashboard/routes.ts"],
    rules: ["processEnv"],
    why: "dashboard route reads OUTPUT_DIR from the environment",
  },
  {
    files: ["src/testGlobalSetup.ts"],
    rules: ["processEnv"],
    why: "vitest's global setup moves TMPDIR and XDG_DATA_HOME into a private run directory",
  },
  {
    files: ["src/kiln/server/store*.ts", "src/startDashboard.ts"],
    rules: ["asyncFunction"],
    why: "the SQLite store wraps node:sqlite's synchronous API in a promise-based open/close, and the embedded dashboard entry point is promise-based",
  },
  {
    files: ["src/kiln/server/job-service*.ts"],
    rules: ["globalTimers"],
    why: "the service is a daemon component: a lease heartbeat and an abort grace period are wall-clock timers, not fibers it can own",
  },
  {
    files: [
      "packages/kiln/src/cli/supervise.ts",
      "packages/kiln/src/cli/supervise/hostModel.ts",
      "packages/kiln/src/cli/supervise/state.ts",
    ],
    rules: ["asyncFunction"],
    why: "the offline CLI adapts Node promises for child processes and persisted state",
  },
  {
    files: ["packages/kiln/src/cli/supervise.ts"],
    rules: ["globalDate", "preferSchemaOverJson", "strictEffectProvide"],
    why: "the CLI timestamps its own invocation, emits JSON output, and provides its runtime layer",
  },
  {
    files: ["packages/kiln/src/cli/supervise/state.ts"],
    rules: ["preferSchemaOverJson"],
    why: "persisted dashboard state is validated by its Zod schema",
  },
];

/**
 * Inline directives that are allowed. Any other disable, enable, ts-ignore,
 * ts-expect-error or effect-diagnostics comment counts as
 * `ratchet/disable-comment`.
 */
export const ALLOWED_DIRECTIVES: readonly Exemption[] = [
  {
    files: TEST_FILES,
    rules: ["@ts-expect-error"],
    why: "type-level tests assert that an option is rejected",
  },
  {
    files: ["src/bwrapPreflight.ts"],
    rules: ["oxlint-disable"],
    why: "bwrap() must throw NativeSandboxUnavailableError at construction (#1272), and construction is synchronous, so its Bubblewrap probe is spawnSync and its os-release read is readFileSync. One file-level node/no-sync disable, nothing else.",
  },
  {
    files: ["src/seatbeltPreflight.ts"],
    rules: ["oxlint-disable"],
    why: "seatbelt() must throw NativeSandboxUnavailableError at construction (#1272), and construction is synchronous, so its sandbox-exec probe is spawnSync and its sandbox-exec check is existsSync. One file-level node/no-sync disable, nothing else.",
  },
  {
    files: ["src/nativeSandboxShutdown.ts"],
    rules: ["oxlint-disable"],
    why: "A native sandbox's private dirs must go when SIGINT/SIGTERM interrupts a run, and the shutdown registry's teardowns are synchronous (the process exits as soon as they return), so the removal is rmSync. One file-level node/no-sync disable, nothing else.",
  },
  {
    files: ["src/kiln/server/job-worker-reap.ts"],
    rules: ["oxlint-disable"],
    why: "Startup recovery stops a worker a crashed daemon left running before the server serves: it verifies the group through /proc or ps and signals it synchronously. One file-level node/no-sync disable, nothing else.",
  },
  {
    files: ["src/dashboard/registry.ts", "src/dashboard/registry-state.ts"],
    rules: ["oxlint-disable"],
    why: "Dashboard state and its persistence are best-effort file IO around registry creation and publish/flush; the ratchet would otherwise flag every sync call.",
  },
  {
    files: ["src/dashboard/jj.ts"],
    rules: ["oxlint-disable"],
    why: "Dashboard jj helper is a single factory with two branches.",
  },
  {
    files: ["src/dashboard/tracker.ts"],
    rules: ["oxlint-disable"],
    why: "Dashboard tracker coordinates run lifecycle.",
  },
  {
    files: ["src/dashboard/routes.ts"],
    rules: ["oxlint-disable"],
    why: "Dashboard route handler is a single dispatch function.",
  },
  {
    files: ["src/dashboard/server.ts"],
    rules: ["oxlint-disable"],
    why: "Dashboard server startup wires several services in one generator.",
  },
  {
    files: ["src/templates/**/*"],
    rules: ["oxlint-disable"],
    why: "Templates are user-scaffolded scripts run directly by the consumer; their lint debt is tracked separately and not ratcheted.",
  },
];
