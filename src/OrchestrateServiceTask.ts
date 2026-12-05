import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { createSandbox } from "./createSandbox.js";
import { loadAndRenderPrompt } from "./orchestrate/index.js";
import type { OrchestrateTaskResult } from "./orchestrate/index.js";
import { OrchestrateError } from "./orchestrate/config.js";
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

/**
 * What the previous attempt learned, for the next one.
 *
 * A retried implementer used to receive an empty section: the reviewer's
 * feedback reached the fixer, but nothing reached the worker being asked to
 * redo the work. A supervisor (or a reviewer) can now leave a note on the
 * failed run's checkpoint, and the resumed implementer reads it here.
 */
const previousAttempt = (context: TaskContext): string => {
  const feedback = context.retryRun?.checkpoint?.feedback;
  if (feedback === undefined || feedback.trim() === "") {
    return "";
  }
  return `## What happened on the last attempt\n\n${feedback}\n\nAddress this before continuing.`;
};

const runImplementer = (
  context: TaskContext,
  sandbox: SandboxHandle,
): Effect.Effect<void, OrchestrateError, FileSystem.FileSystem> =>
  Effect.flatMap(
    loadAndRenderPrompt("implement", {
      ...sharedPromptVars(context),
      FIX_SECTION: previousAttempt(context),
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
  Effect.gen(function* () {
    const provider = yield* context.makeSandbox();
    const sandbox = yield* attempt(
      `Could not create workspace for ${context.task.key}`,
      () =>
        createSandbox({
          branch: context.task.branch,
          cwd: context.cwd,
          vcs: context.vcs,
          sandbox: provider,
          _orchestrationWorkspace: context.retryRun?.checkpoint?.workspace,
        }),
    );
    // Where the agent's work is, so a failure can point at it. A failed
    // deliverable keeps its workspace: the work is recoverable, and the
    // operator needs to know where to look.
    const workspacePath = sandbox.worktreePath;
    return yield* runTaskInSandbox(context, sandbox).pipe(
      Effect.mapError(
        (error) =>
          new OrchestrateError({
            message: `${error.message}\n\nThe agent's work was kept in ${workspacePath}.`,
          }),
      ),
    );
  });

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
