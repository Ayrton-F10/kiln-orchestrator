import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import {
  assertCleanWorkingTree,
  detectVcs,
  describeError,
  loadAndRenderPrompt,
  makeAgentProvider,
  makeSandboxProvider,
  OrchestrateError,
  parsePlan,
  parseReview,
  planOrchestrationWaves,
  planSchema,
  readOrchestrateConfigFile,
  resolveOrchestrateConfig,
} from "./orchestrate/index.js";
import type {
  OrchestrateFlags,
  OrchestrateTask,
  OrchestrateTaskResult,
} from "./orchestrate/index.js";
import { createSandbox } from "./createSandbox.js";
import { Display } from "./Display.js";
import { Output } from "./Output.js";
import { run, startDashboard } from "./run.js";
import { suspendSignalShutdown } from "./shutdownRegistry.js";

export {
  planOrchestrationWaves,
  resolveOrchestrateConfig,
} from "./orchestrate/index.js";
export type {
  OrchestrateConfig,
  OrchestrateFileConfig,
  OrchestrateFlags,
  OrchestrateTask,
} from "./orchestrate/index.js";

/** What the CLI passes to the orchestration service. */
import type { SandcastleDashboard } from "./dashboard/types.js";

export interface OrchestrateRepoOptions {
  readonly cwd: string;
  readonly taskFile: string;
  readonly flags: OrchestrateFlags;
  readonly name?: string;
  /** When provided, reuse this dashboard instead of starting a new one (web mode). */
  readonly dashboard?: SandcastleDashboard;
}

type SandboxHandle = Awaited<ReturnType<typeof createSandbox>>;

const attempt = <A>(label: string, thunk: () => Promise<A>) =>
  Effect.tryPromise({
    try: thunk,
    catch: (error) =>
      new OrchestrateError({ message: `${label}: ${describeError(error)}` }),
  });

/** Open the dashboard URL in the host browser. A missing browser is not fatal. */
const openBrowser = (url: string): Effect.Effect<void> =>
  Effect.sync(() => {
    const launch = (command: string, args: readonly string[]): void => {
      try {
        const child = execFile(command, [...args], () => undefined);
        child.once("error", () => undefined);
      } catch {
        // No browser, or no permission to launch one: the URL is already printed.
      }
    };
    if (process.platform === "win32") {
      launch("cmd", ["/c", "start", "", url]);
    } else if (process.platform === "darwin") {
      launch("open", [url]);
    } else {
      launch("xdg-open", [url]);
    }
  });

const closeSandbox = (sandbox: SandboxHandle): Effect.Effect<void> =>
  Effect.tryPromise({
    try: () => sandbox.close(),
    catch: (error) =>
      new OrchestrateError({
        message: `Could not close workspace: ${describeError(error)}`,
      }),
  }).pipe(Effect.ignore);

interface TaskContext {
  readonly task: OrchestrateTask;
  readonly cwd: string;
  readonly vcs: "git" | "jj";
  readonly agent: ReturnType<typeof makeAgentProvider>;
  readonly makeSandbox: () => Effect.Effect<
    ReturnType<typeof makeSandboxProvider>,
    OrchestrateError
  >;
  readonly maxIterations: number;
  readonly signal: AbortSignal;
  readonly keepInterruptHandler: () => void;
  readonly dashboard: import("./dashboard/types.js").SandcastleDashboard | undefined;
}

/** Register a phase as a run in the dashboard (if provided) and return a logging bridge. */
const trackPhase = (
  dashboard: import("./dashboard/types.js").SandcastleDashboard | undefined,
  label: string,
): { runId: string; bridge: import("./run.js").LoggingOption | undefined } => {
  if (dashboard === undefined) {
    return { runId: "", bridge: undefined };
  }
  const runId = crypto.randomUUID();
  const bridge = dashboard.createLoggingBridge(runId, label);
  return { runId, bridge };
};

/** Mark a tracked phase as completed or failed in the dashboard. */
const finishPhase = (
  dashboard: import("./dashboard/types.js").SandcastleDashboard | undefined,
  runId: string,
  status: "completed" | "failed",
): void => {
  if (dashboard === undefined || runId === "") return;
  const entry = dashboard.runs.get(runId);
  if (entry === undefined) return;
  entry.status = status;
  entry.finishedAt = new Date();
  dashboard.publish({
    type: status === "completed" ? "run_completed" : "run_failed",
    runId,
    timestamp: entry.finishedAt,
    ...(status === "failed" ? { error: "Phase failed" } : {}),
  });
};

const acceptanceList = (task: OrchestrateTask): string =>
  task.acceptance.length === 0
    ? "- No explicit criteria were supplied; use the deliverable brief."
    : task.acceptance.map((item) => `- ${item}`).join("\n");

/** Implementer, reviewer and one bounded fix pass in one shared workspace. */
const executeTask = (
  context: TaskContext,
): Effect.Effect<
  OrchestrateTaskResult,
  OrchestrateError,
  FileSystem.FileSystem
> =>
  Effect.flatMap(context.makeSandbox(), (provider) =>
    attempt(`Could not create workspace for ${context.task.key}`, () =>
      createSandbox({
        branch: context.task.branch,
        cwd: context.cwd,
        vcs: context.vcs,
        sandbox: provider,
      }),
    ).pipe(
      Effect.tap(() => Effect.sync(context.keepInterruptHandler)),
      Effect.flatMap((sandbox) =>
        Effect.gen(function* () {
          const acceptance = acceptanceList(context.task);
          const shared = {
            TASK_KEY: context.task.key,
            TASK_TITLE: context.task.title,
            TASK_BODY: context.task.body,
            ACCEPTANCE: acceptance,
            BRANCH: context.task.branch,
            VCS: context.vcs,
          };
          const implementPrompt = yield* loadAndRenderPrompt("implement", {
            ...shared,
            FIX_SECTION: "",
          });
          const implementTracking = trackPhase(
            context.dashboard,
            `implementer-${context.task.key}`,
          );
          yield* attempt(`${context.task.key}: implementer failed`, () =>
            sandbox.run({
              name: "implementer",
              maxIterations: context.maxIterations,
              agent: context.agent,
              prompt: implementPrompt,
              signal: context.signal,
              ...(implementTracking.bridge !== undefined ? { logging: implementTracking.bridge } : {}),
            }),
          ).pipe(
            Effect.tap(() => Effect.sync(() => finishPhase(context.dashboard, implementTracking.runId, "completed"))),
            Effect.tapError(() => Effect.sync(() => finishPhase(context.dashboard, implementTracking.runId, "failed"))),
          );

          const reviewPrompt = yield* loadAndRenderPrompt("review", shared);
          const reviewRun = (name: string) => {
            const reviewTracking = trackPhase(context.dashboard, `${name}-${context.task.key}`);
            return attempt(`${context.task.key}: reviewer failed`, () =>
              sandbox.run({
                name,
                maxIterations: 1,
                agent: context.agent,
                prompt: reviewPrompt,
                signal: context.signal,
                ...(reviewTracking.bridge !== undefined ? { logging: reviewTracking.bridge } : {}),
              }),
            ).pipe(
              Effect.tap(() => Effect.sync(() => finishPhase(context.dashboard, reviewTracking.runId, "completed"))),
              Effect.tapError(() => Effect.sync(() => finishPhase(context.dashboard, reviewTracking.runId, "failed"))),
            );
          };
          let review = parseReview((yield* reviewRun("reviewer")).stdout);
          if (!review.approved) {
            const fixPrompt = yield* loadAndRenderPrompt("implement", {
              ...shared,
              FIX_SECTION: `## Reviewer feedback\n\n${review.comments}\n\nAddress every point above in place before finishing.`,
            });
            const fixTracking = trackPhase(context.dashboard, `fixer-${context.task.key}`);
            yield* attempt(`${context.task.key}: fix failed`, () =>
              sandbox.run({
                name: "fixer",
                maxIterations: 1,
                agent: context.agent,
                prompt: fixPrompt,
                signal: context.signal,
                ...(fixTracking.bridge !== undefined ? { logging: fixTracking.bridge } : {}),
              }),
            ).pipe(
              Effect.tap(() => Effect.sync(() => finishPhase(context.dashboard, fixTracking.runId, "completed"))),
              Effect.tapError(() => Effect.sync(() => finishPhase(context.dashboard, fixTracking.runId, "failed"))),
            );
            review = parseReview((yield* reviewRun("re-reviewer")).stdout);
          }
          return {
            task: context.task,
            status: review.approved ? "completed" : "failed",
            review: review.approved ? "approved" : "changes requested",
            branch: context.task.branch,
            detail: review.approved ? undefined : review.comments,
          } satisfies OrchestrateTaskResult;
        }).pipe(Effect.ensuring(closeSandbox(sandbox))),
      ),
    ),
  );

const executeTaskSafely = (
  context: TaskContext,
): Effect.Effect<OrchestrateTaskResult, never, FileSystem.FileSystem> =>
  executeTask(context).pipe(
    Effect.catchAll((error) =>
      Effect.succeed({
        task: context.task,
        status: "failed" as const,
        review: "not reviewed" as const,
        branch: context.task.branch,
        detail: error.message,
      }),
    ),
  );

const printSummary = (
  results: readonly OrchestrateTaskResult[],
): Effect.Effect<void, never, Display> =>
  Effect.gen(function* () {
    const display = yield* Display;
    const rows: Record<string, string> = {};
    for (const [index, result] of results.entries()) {
      const detail = result.detail === undefined ? "" : ` | ${result.detail}`;
      rows[`${index + 1}. ${result.task.key}`] =
        `${result.status} | review: ${result.review} | ${result.branch}${detail}`;
    }
    yield* display.summary("Orchestration summary", rows);
  });

/**
 * Run one orchestration in the current repository. The dashboard stays open
 * until SIGINT; the final table is printed when it closes.
 */
export const orchestrateRepo = (
  options: OrchestrateRepoOptions,
): Effect.Effect<void, OrchestrateError, FileSystem.FileSystem | Display> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const display = yield* Display;
    const taskPath = resolve(options.cwd, options.taskFile);
    const taskDocument = yield* fs.readFileString(taskPath).pipe(
      Effect.mapError(
        (error) =>
          new OrchestrateError({
            message: `Could not read task document ${taskPath}: ${describeError(error)}`,
          }),
      ),
    );
    const fileConfig = yield* readOrchestrateConfigFile(options.cwd);
    const detectedVcs = yield* detectVcs(options.cwd);
    const config = resolveOrchestrateConfig({
      flags: options.flags,
      file: fileConfig,
      detectedVcs,
    });
    if (options.dashboard === undefined) {
      yield* assertCleanWorkingTree(options.cwd, config.vcs);
    }

    const agent = yield* Effect.try({
      try: () => makeAgentProvider(config.agent, config.model),
      catch: (error) => new OrchestrateError({ message: describeError(error) }),
    });
    const makeSandbox = (): Effect.Effect<
      ReturnType<typeof makeSandboxProvider>,
      OrchestrateError
    > =>
      Effect.try({
        try: () => makeSandboxProvider(config.sandbox),
        catch: (error) =>
          new OrchestrateError({ message: describeError(error) }),
      });

    const beforeInterrupt = process.listeners("SIGINT");
    const controller = new AbortController();
    let interrupted = false;
    let resolveInterrupt: (() => void) | undefined;
    const onInterrupt = () => {
      interrupted = true;
      controller.abort();
      resolveInterrupt?.();
    };
    // The dashboard and each sandbox register their own SIGINT handler that
    // exits immediately. Keep only pre-existing listeners and ours so cleanup
    // and the final table can finish before this command exits.
    const keepInterruptHandler = (): void => {
      for (const listener of process.listeners("SIGINT")) {
        if (listener !== onInterrupt && !beforeInterrupt.includes(listener)) {
          process.off("SIGINT", listener);
        }
      }
    };

    const dashboard =
      options.dashboard ??
      (yield* attempt("Could not start the dashboard", () =>
        startDashboard({
          cwd: options.cwd,
          vcs: config.vcs,
          ...(config.port === undefined ? {} : { port: config.port }),
        }),
      ));
    if (options.dashboard === undefined) {
      keepInterruptHandler();
    }
    // Sandboxes and worktrees register shared shutdown listeners that exit on
    // SIGINT. Suspend that exit while we own the dashboard so our handler can
    // abort the run, close the dashboard and print the summary first.
    const restoreSignalShutdown = suspendSignalShutdown();
    if (options.dashboard === undefined) {
      process.on("SIGINT", onInterrupt);
      yield* display.status(`Dashboard: ${dashboard.url}`, "info");
      yield* openBrowser(dashboard.url);
    }

    const waitForInterrupt = Effect.async<void>((resume) => {
      if (interrupted) {
        resume(Effect.void);
        return;
      }
      resolveInterrupt = () => resume(Effect.void);
    });

    const results: OrchestrateTaskResult[] = [];
    const phases = Effect.gen(function* () {
      yield* display.status("Planning the task document...", "info");
      const plannerSandbox = yield* makeSandbox();
      const planPrompt = yield* loadAndRenderPrompt("plan", {
        TASK_FILE: options.taskFile,
        TASK_DOCUMENT: taskDocument,
        REPO_CONTEXT: `Repository path: ${options.cwd}`,
        VCS: config.vcs,
      });
      keepInterruptHandler();
      const plannerTracking = trackPhase(options.dashboard, "planner");
      const planResult = yield* attempt("Planner failed", () =>
        run({
          agent,
          sandbox: plannerSandbox,
          cwd: options.cwd,
          vcs: config.vcs,
          name: "planner",
          maxIterations: 1,
          prompt: planPrompt,
          signal: controller.signal,
          output: Output.object({ tag: "plan", schema: planSchema }),
          ...(plannerTracking.bridge !== undefined ? { logging: plannerTracking.bridge } : {}),
        }),
      ).pipe(
        Effect.tap(() => Effect.sync(() => finishPhase(options.dashboard, plannerTracking.runId, "completed"))),
        Effect.tapError(() => Effect.sync(() => finishPhase(options.dashboard, plannerTracking.runId, "failed"))),
        Effect.ensuring(Effect.sync(keepInterruptHandler)),
      );
      const tasks = yield* Effect.try({
        try: () => parsePlan(planResult.output),
        catch: (error) =>
          new OrchestrateError({
            message: `Invalid plan: ${describeError(error)}`,
          }),
      });
      const waves = yield* Effect.try({
        try: () => planOrchestrationWaves(tasks, config.agents),
        catch: (error) =>
          new OrchestrateError({
            message: `Invalid dependency graph: ${describeError(error)}`,
          }),
      });
      yield* display.status(
        `Plan: ${tasks.length} deliverable(s) in ${waves.length} wave(s).`,
        "success",
      );

      const failed = new Set<string>();
      for (const wave of waves) {
        const blocked = wave.filter((task) =>
          task.dependsOn.some((dependency) => failed.has(dependency)),
        );
        for (const task of blocked) {
          results.push({
            task,
            status: "blocked",
            review: "not reviewed",
            branch: task.branch,
            detail: "A dependency failed.",
          });
          // Propagate the block: anything depending on a blocked deliverable
          // must not be scheduled in a later wave.
          failed.add(task.key);
        }
        const ready = wave.filter((task) => !blocked.includes(task));
        const settled = yield* Effect.forEach(
          ready,
          (task) =>
            executeTaskSafely({
              task,
              cwd: options.cwd,
              vcs: config.vcs,
              agent,
              makeSandbox,
              maxIterations: config.maxIterations,
              signal: controller.signal,
              keepInterruptHandler,
              dashboard: options.dashboard,
            }),
          { concurrency: config.agents },
        );
        for (const result of settled) {
          results.push(result);
          if (result.status !== "completed") {
            failed.add(result.task.key);
          }
        }
      }

      const completed = results.filter(
        (result) => result.status === "completed",
      );
      if (completed.length > 0) {
        const mergerSandbox = yield* makeSandbox();
        const mergePrompt = yield* loadAndRenderPrompt("merge", {
          BRANCHES: completed.map((result) => `- ${result.branch}`).join("\n"),
          TASKS: completed
            .map((result) => `- ${result.task.key}: ${result.task.title}`)
            .join("\n"),
          VCS: config.vcs,
        });
        keepInterruptHandler();
        const mergerTracking = trackPhase(options.dashboard, "merger");
        yield* attempt("Integration failed", () =>
          run({
            agent,
            sandbox: mergerSandbox,
            cwd: options.cwd,
            vcs: config.vcs,
            name: "merger",
            maxIterations: 1,
            prompt: mergePrompt,
            signal: controller.signal,
            ...(mergerTracking.bridge !== undefined ? { logging: mergerTracking.bridge } : {}),
          }),
        ).pipe(
          Effect.ensuring(Effect.sync(keepInterruptHandler)),
          Effect.tap(() => Effect.sync(() => finishPhase(options.dashboard, mergerTracking.runId, "completed"))),
          Effect.tapError(() => Effect.sync(() => finishPhase(options.dashboard, mergerTracking.runId, "failed"))),
          Effect.tap(() => display.status("Integration complete.", "success")),
          Effect.catchAll((error) => display.status(error.message, "warn")),
          Effect.asVoid,
        );
      }

      if (options.dashboard === undefined) {
        yield* display.status("Press Ctrl+C to close the dashboard.", "info");
        yield* waitForInterrupt;
      }
    });

    const cleanup = Effect.gen(function* () {
      if (options.dashboard === undefined) {
        yield* Effect.tryPromise({
          try: () => dashboard.close(),
          catch: (error) =>
            new OrchestrateError({
              message: `Could not close the dashboard: ${describeError(error)}`,
            }),
        }).pipe(Effect.ignore);
      }
      yield* printSummary(results);
      yield* Effect.sync(() => {
        process.off("SIGINT", onInterrupt);
        restoreSignalShutdown();
      });
    });

    yield* phases.pipe(Effect.ensuring(cleanup));
    if (options.dashboard === undefined) {
      yield* Effect.sync(() => process.exit(0));
    }
  });

/**
 * Run an orchestration from an inline prompt. Writes the prompt to a temp file
 * under `.sandcastle/` and delegates to {@link orchestrateRepo}.
 */
export const orchestratePrompt = (options: {
  readonly cwd: string;
  readonly prompt: string;
  readonly flags: OrchestrateFlags;
  readonly name?: string;
  readonly dashboard?: SandcastleDashboard;
}): Effect.Effect<void, OrchestrateError, FileSystem.FileSystem | Display> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const display = yield* Display;
    const dir = resolve(options.cwd, ".sandcastle");
    yield* fs.makeDirectory(dir, { recursive: true }).pipe(Effect.orElseSucceed(() => undefined));
    const taskFile = `.sandcastle/orchestrate-${Date.now()}.md`;
    const taskPath = resolve(options.cwd, taskFile);
    yield* fs.writeFileString(taskPath, options.prompt).pipe(
      Effect.mapError(
        (error) =>
          new OrchestrateError({
            message: `Could not write task document: ${describeError(error)}`,
          }),
      ),
    );
    if (options.name !== undefined && options.name !== "") {
      yield* display.status(`Orchestration: ${options.name}`, "info");
    }
    return yield* orchestrateRepo({
      cwd: options.cwd,
      taskFile,
      flags: options.flags,
      name: options.name,
      dashboard: options.dashboard,
    });
  });
