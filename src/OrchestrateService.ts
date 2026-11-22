import { execFile } from "node:child_process";
import { basename, resolve } from "node:path";
import { FileSystem } from "@effect/platform";
import { Effect, Schedule } from "effect";
import {
  assertCleanWorkingTree,
  detectVcs,
  describeError,
  hostGit,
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
  runPrAgentReview,
} from "./orchestrate/index.js";
import type {
  OrchestrateFlags,
  OrchestrateTask,
  OrchestrateTaskResult,
  ReviewAgent,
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
  ReviewAgent,
} from "./orchestrate/index.js";

/** What the CLI passes to the orchestration service. */
import type {
  PhaseKind,
  RunMeta,
  SandcastleDashboard,
} from "./dashboard/types.js";

export interface OrchestrateRepoOptions {
  readonly cwd: string;
  readonly taskFile: string;
  readonly flags: OrchestrateFlags;
  readonly name?: string;
  /** When provided, reuse this dashboard instead of starting a new one (web mode). */
  readonly dashboard?: SandcastleDashboard;
  /** Stable id for this orchestration; generated when omitted. */
  readonly orchestrationId?: string;
}

type SandboxHandle = Awaited<ReturnType<typeof createSandbox>>;

const attempt = <A>(label: string, thunk: () => Promise<A>) =>
  Effect.tryPromise({
    try: thunk,
    catch: (error) =>
      new OrchestrateError({ message: `${label}: ${describeError(error)}` }),
  });

/** Open the dashboard URL in the host browser. A missing browser is not fatal. */
export const openBrowser = (url: string): Effect.Effect<void> =>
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
  readonly reviewAgent: ReviewAgent;
  readonly orchestrationId: string;
  readonly orchestrationName: string;
  /** 1-based wave the scheduler placed this deliverable in. */
  readonly wave: number;
  /** 1-based position of this deliverable in the plan. */
  readonly taskIndex: number;
  /** Host HEAD captured before work, used as the base for PR-Agent git diffs. */
  readonly baseRef: string;
  readonly signal: AbortSignal;
  readonly keepInterruptHandler: () => void;
  readonly dashboard: SandcastleDashboard | undefined;
}

interface ReviewVerdict {
  readonly approved: boolean;
  /** Actionable feedback for the fixer and the final summary. */
  readonly feedback: string;
}

/** The plan coordinates a phase needs to name and position its run. */
interface PhaseTask {
  readonly key: string;
  readonly title: string;
  readonly wave: number;
  readonly index: number;
}

const phaseLabel = (phase: PhaseKind, task?: PhaseTask): string =>
  task === undefined ? phase : `${phase}-${task.key}`;

/**
 * Register a phase as a run in the dashboard (if provided) and return a logging
 * bridge. Run IDs are stable for one orchestration, so a re-render never
 * mistakes a restarted phase for a new deliverable.
 */
const trackPhase = (
  dashboard: SandcastleDashboard | undefined,
  params: {
    readonly orchestrationId: string;
    readonly orchestrationName: string;
    readonly phase: PhaseKind;
    readonly task?: PhaseTask;
  },
): { runId: string; bridge: import("./run.js").LoggingOption | undefined } => {
  if (dashboard === undefined) {
    return { runId: "", bridge: undefined };
  }
  const { orchestrationId, orchestrationName, phase, task } = params;
  const runId =
    task === undefined
      ? `${orchestrationId}:${phase}`
      : `${orchestrationId}:${phase}:${task.key}`;
  const meta: RunMeta = {
    orchestrationId,
    orchestrationName,
    phase,
    ...(task === undefined
      ? {}
      : {
          taskKey: task.key,
          taskTitle: task.title,
          wave: task.wave,
          taskIndex: task.index,
        }),
  };
  const bridge = dashboard.createLoggingBridge(
    runId,
    phaseLabel(phase, task),
    meta,
  );
  return { runId, bridge };
};

/** Mark a tracked phase as completed or failed in the dashboard. */
const finishPhase = (
  dashboard: SandcastleDashboard | undefined,
  runId: string,
  status: "completed" | "failed",
  error?: string,
): void => {
  if (dashboard === undefined || runId === "") return;
  const entry = dashboard.runs.get(runId);
  if (entry === undefined) return;
  entry.status = status;
  if (error !== undefined) {
    entry.error = error;
  }
  entry.finishedAt = new Date();
  dashboard.publish({
    type: status === "completed" ? "run_completed" : "run_failed",
    runId,
    timestamp: entry.finishedAt,
    ...(status === "failed" ? { error: error ?? "Phase failed" } : {}),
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
          const taskPhase: PhaseTask = {
            key: context.task.key,
            title: context.task.title,
            wave: context.wave,
            index: context.taskIndex,
          };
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
          const implementTracking = trackPhase(context.dashboard, {
            orchestrationId: context.orchestrationId,
            orchestrationName: context.orchestrationName,
            phase: "implementer",
            task: taskPhase,
          });
          yield* attempt(`${context.task.key}: implementer failed`, () =>
            sandbox.run({
              name: "implementer",
              maxIterations: context.maxIterations,
              agent: context.agent,
              prompt: implementPrompt,
              signal: context.signal,
              ...(implementTracking.bridge !== undefined
                ? { logging: implementTracking.bridge }
                : {}),
            }),
          ).pipe(
            Effect.tap(() =>
              Effect.sync(() =>
                finishPhase(
                  context.dashboard,
                  implementTracking.runId,
                  "completed",
                ),
              ),
            ),
            Effect.tapError((error) =>
              Effect.sync(() =>
                finishPhase(
                  context.dashboard,
                  implementTracking.runId,
                  "failed",
                  describeError(error),
                ),
              ),
            ),
          );

          const builtinReview = (
            phase: "reviewer" | "re-reviewer",
          ): Effect.Effect<
            ReviewVerdict,
            OrchestrateError,
            FileSystem.FileSystem
          > =>
            Effect.flatMap(loadAndRenderPrompt("review", shared), (prompt) => {
              const reviewTracking = trackPhase(context.dashboard, {
                orchestrationId: context.orchestrationId,
                orchestrationName: context.orchestrationName,
                phase,
                task: taskPhase,
              });
              return attempt(`${context.task.key}: reviewer failed`, () =>
                sandbox.run({
                  name: phase,
                  maxIterations: 1,
                  agent: context.agent,
                  prompt,
                  signal: context.signal,
                  ...(reviewTracking.bridge === undefined
                    ? {}
                    : { logging: reviewTracking.bridge }),
                }),
              ).pipe(
                Effect.map((result) => {
                  const parsed = parseReview(result.stdout);
                  return {
                    approved: parsed.approved,
                    feedback: parsed.comments,
                  };
                }),
                Effect.tap(() =>
                  Effect.sync(() => {
                    finishPhase(
                      context.dashboard,
                      reviewTracking.runId,
                      "completed",
                    );
                  }),
                ),
                Effect.tapError((error) =>
                  Effect.sync(() => {
                    finishPhase(
                      context.dashboard,
                      reviewTracking.runId,
                      "failed",
                    );
                  }),
                ),
              );
            });

          const prAgentReview = (
            phase: "reviewer" | "re-reviewer",
            attemptNumber: number,
          ): Effect.Effect<ReviewVerdict, OrchestrateError> => {
            const reviewTracking = trackPhase(context.dashboard, {
              orchestrationId: context.orchestrationId,
              orchestrationName: context.orchestrationName,
              phase,
              task: taskPhase,
            });
            return Effect.gen(function* () {
              const result = yield* runPrAgentReview({
                cwd: context.cwd,
                worktreePath: sandbox.worktreePath,
                branch: context.task.branch,
                vcs: context.vcs,
                baseRef: sandbox.workspace?.baseRev ?? context.baseRef,
                orchestrationId: context.orchestrationId,
                taskKey: context.task.key,
                taskTitle: context.task.title,
                taskBody: context.task.body,
                acceptance: context.task.acceptance,
                attempt: attemptNumber,
                ...(context.signal === undefined
                  ? {}
                  : { signal: context.signal }),
              });
              const entry = context.dashboard?.runs.get(reviewTracking.runId);
              if (entry !== undefined) {
                entry.reportPath = result.reportPath;
                entry.partial = result.policy.partial;
              }
              return {
                approved: result.policy.approved,
                feedback: result.feedback,
              };
            }).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  finishPhase(
                    context.dashboard,
                    reviewTracking.runId,
                    "completed",
                  );
                }),
              ),
              Effect.tapError((error) =>
                Effect.sync(() => {
                  finishPhase(
                    context.dashboard,
                    reviewTracking.runId,
                    "failed",
                    describeError(error),
                  );
                }),
              ),
            );
          };

          const reviewAttempt = (
            phase: "reviewer" | "re-reviewer",
            attemptNumber: number,
          ): Effect.Effect<
            ReviewVerdict,
            OrchestrateError,
            FileSystem.FileSystem
          > =>
            context.reviewAgent === "pr-agent"
              ? prAgentReview(phase, attemptNumber)
              : builtinReview(phase);

          let review = yield* reviewAttempt("reviewer", 1);
          if (!review.approved) {
            const fixPrompt = yield* loadAndRenderPrompt("implement", {
              ...shared,
              FIX_SECTION: `## Reviewer feedback\n\n${review.feedback}\n\nAddress every point above in place before finishing.`,
            });
            const fixTracking = trackPhase(context.dashboard, {
              orchestrationId: context.orchestrationId,
              orchestrationName: context.orchestrationName,
              phase: "fixer",
              task: taskPhase,
            });
            yield* attempt(`${context.task.key}: fix failed`, () =>
              sandbox.run({
                name: "fixer",
                maxIterations: 1,
                agent: context.agent,
                prompt: fixPrompt,
                signal: context.signal,
                ...(fixTracking.bridge !== undefined
                  ? { logging: fixTracking.bridge }
                  : {}),
              }),
            ).pipe(
              Effect.tap(() =>
                Effect.sync(() =>
                  finishPhase(
                    context.dashboard,
                    fixTracking.runId,
                    "completed",
                  ),
                ),
              ),
              Effect.tapError((error) =>
                Effect.sync(() =>
                  finishPhase(
                    context.dashboard,
                    fixTracking.runId,
                    "failed",
                    describeError(error),
                  ),
                ),
              ),
            );
            review = yield* reviewAttempt("re-reviewer", 2);
          }
          return {
            task: context.task,
            status: review.approved ? "completed" : "failed",
            review: review.approved ? "approved" : "changes requested",
            branch: context.task.branch,
            detail: review.approved ? undefined : review.feedback,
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
    const fileConfig = yield* readOrchestrateConfigFile(options.cwd);
    if (fileConfig === undefined) {
      return yield* new OrchestrateError({
        message: `No .sandcastle/config.json found in ${options.cwd}. Run \`kiln init\` first.`,
      });
    }
    const taskPath = resolve(options.cwd, options.taskFile);
    const taskDocument = yield* fs.readFileString(taskPath).pipe(
      Effect.mapError(
        (error) =>
          new OrchestrateError({
            message: `Could not read task document ${taskPath}: ${describeError(error)}`,
          }),
      ),
    );
    const detectedVcs = yield* detectVcs(options.cwd);
    const config = resolveOrchestrateConfig({
      flags: options.flags,
      file: fileConfig,
      detectedVcs,
    });
    if (options.dashboard === undefined) {
      yield* assertCleanWorkingTree(options.cwd, config.vcs);
    }
    const orchestrationId = options.orchestrationId ?? crypto.randomUUID();
    const orchestrationName =
      options.name !== undefined && options.name.trim() !== ""
        ? options.name
        : basename(options.taskFile).replace(/\.md$/u, "");
    const baseRef =
      config.vcs === "git"
        ? yield* hostGit(["rev-parse", "HEAD"], options.cwd).pipe(
            Effect.map((sha) => sha.trim()),
            Effect.mapError(
              (error) =>
                new OrchestrateError({
                  message: `Could not read HEAD: ${describeError(error)}`,
                }),
            ),
          )
        : "";

    const agent = yield* Effect.try({
      try: () => makeAgentProvider(config.agent, config.model),
      catch: (error) => new OrchestrateError({ message: describeError(error) }),
    });
    const makeSandbox = (): Effect.Effect<
      ReturnType<typeof makeSandboxProvider>,
      OrchestrateError
    > =>
      Effect.try({
        try: () =>
          makeSandboxProvider(config.sandbox, {
            packageCaches: config.packageCaches,
          }),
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
      const plannerTracking = trackPhase(dashboard, {
        orchestrationId,
        orchestrationName,
        phase: "planner",
      });
      const planAttempt = attempt("Planner failed", () =>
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
          ...(plannerTracking.bridge !== undefined
            ? { logging: plannerTracking.bridge }
            : {}),
        }),
      );
      // Retry with a fresh session: `Output.object.maxRetries` resumes the
      // failed session, which standalone agents do not persist. Re-running the
      // planner is the same cost and works for every provider.
      const planResult = yield* Effect.retry(
        planAttempt,
        Schedule.recurs(2),
      ).pipe(
        Effect.tap(() =>
          Effect.sync(() =>
            finishPhase(dashboard, plannerTracking.runId, "completed"),
          ),
        ),
        Effect.tapError((error) =>
          Effect.sync(() =>
            finishPhase(
              dashboard,
              plannerTracking.runId,
              "failed",
              describeError(error),
            ),
          ),
        ),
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

      const taskIndexByKey = new Map(
        tasks.map((task, index) => [task.key, index + 1]),
      );
      const waveByKey = new Map<string, number>();
      waves.forEach((wave, index) => {
        for (const task of wave) waveByKey.set(task.key, index + 1);
      });
      dashboard.declarePlan({
        orchestrationId,
        name: orchestrationName,
        createdAt: new Date().toISOString(),
        globalPhases: ["planner", "merger"],
        taskPhases: ["implementer", "reviewer"],
        tasks: tasks.map((task, index) => ({
          key: task.key,
          title: task.title,
          body: task.body,
          branch: task.branch,
          acceptance: task.acceptance,
          dependsOn: task.dependsOn,
          index: index + 1,
          wave: waveByKey.get(task.key) ?? 1,
        })),
      });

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
          dashboard.blockTask(orchestrationId, task.key);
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
              reviewAgent: config.reviewAgent,
              orchestrationId,
              orchestrationName,
              wave: waveByKey.get(task.key) ?? 1,
              taskIndex: taskIndexByKey.get(task.key) ?? 1,
              baseRef,
              signal: controller.signal,
              keepInterruptHandler,
              dashboard,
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
        const mergerTracking = trackPhase(dashboard, {
          orchestrationId,
          orchestrationName,
          phase: "merger",
        });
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
            ...(mergerTracking.bridge !== undefined
              ? { logging: mergerTracking.bridge }
              : {}),
          }),
        ).pipe(
          Effect.ensuring(Effect.sync(keepInterruptHandler)),
          Effect.tap(() =>
            Effect.sync(() =>
              finishPhase(dashboard, mergerTracking.runId, "completed"),
            ),
          ),
          Effect.tapError((error) =>
            Effect.sync(() =>
              finishPhase(
                dashboard,
                mergerTracking.runId,
                "failed",
                describeError(error),
              ),
            ),
          ),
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
  /** Stable id for this orchestration; generated when omitted. */
  readonly orchestrationId?: string;
}): Effect.Effect<void, OrchestrateError, FileSystem.FileSystem | Display> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const display = yield* Display;
    const fileConfig = yield* readOrchestrateConfigFile(options.cwd);
    if (fileConfig === undefined) {
      return yield* new OrchestrateError({
        message: `No .sandcastle/config.json found in ${options.cwd}. Run \`kiln init\` first.`,
      });
    }
    const dir = resolve(options.cwd, ".sandcastle");
    yield* fs
      .makeDirectory(dir, { recursive: true })
      .pipe(Effect.orElseSucceed(() => undefined));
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
      ...(options.orchestrationId === undefined
        ? {}
        : { orchestrationId: options.orchestrationId }),
    });
  });
