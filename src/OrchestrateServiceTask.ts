import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { createSandbox } from "./createSandbox.js";
import { loadAndRenderPrompt } from "./orchestrate/index.js";
import type {
  OrchestrateError,
  OrchestrateTaskResult,
} from "./orchestrate/index.js";
import { attempt, finishPhase } from "./OrchestrateServiceShared.js";
import {
  closeSandbox,
  runTrackedRun,
  sharedPromptVars,
  trackerFor,
} from "./OrchestrateServiceSandbox.js";
import type {
  SandboxHandle,
  TaskContext,
} from "./OrchestrateServiceSandbox.js";
import {
  buildTaskResult,
  reviewOrchestration,
} from "./OrchestrateServiceReview.js";

const runImplementer = (
  context: TaskContext,
  sandbox: SandboxHandle,
): Effect.Effect<void, OrchestrateError, FileSystem.FileSystem> =>
  Effect.flatMap(
    loadAndRenderPrompt("implement", {
      ...sharedPromptVars(context),
      FIX_SECTION: "",
    }),
    (prompt) => {
      const tracking = trackerFor(context, sandbox)("implementer");
      return runTrackedRun({
        context,
        sandbox,
        tracking,
        name: "implementer",
        prompt,
        maxIterations: context.maxIterations,
        label: "implementer failed",
      });
    },
  );

const runTaskInSandbox = (
  context: TaskContext,
  sandbox: SandboxHandle,
): Effect.Effect<
  OrchestrateTaskResult,
  OrchestrateError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const retryPhase = context.retryRun?.meta?.phase;
    if (retryPhase === undefined || retryPhase === "implementer") {
      yield* runImplementer(context, sandbox);
    }
    const { review, noChanges } = yield* reviewOrchestration({
      context,
      sandbox,
      retryPhase,
    });
    return buildTaskResult(context, review, noChanges);
  }).pipe(Effect.ensuring(closeSandbox(sandbox)));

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
        _orchestrationWorkspace: context.retryRun?.checkpoint?.workspace,
      }),
    ).pipe(Effect.flatMap((sandbox) => runTaskInSandbox(context, sandbox))),
  );

export const executeTaskSafely = (
  context: TaskContext,
): Effect.Effect<OrchestrateTaskResult, never, FileSystem.FileSystem> =>
  executeTask(context).pipe(
    Effect.catchAll((error) =>
      Effect.gen(function* () {
        if (
          context.retryRun !== undefined &&
          context.dashboard?.runs.get(context.retryRun.runId) ===
            context.retryRun
        ) {
          yield* finishPhase({
            dashboard: context.dashboard,
            runId: context.retryRun.runId,
            status: "failed",
            error: error.message,
          });
        }
        return {
          task: context.task,
          status: "failed" as const,
          review: "not reviewed" as const,
          branch: context.task.branch,
          detail: error.message,
        };
      }),
    ),
  );
