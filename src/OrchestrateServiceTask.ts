import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { createSandbox } from "./kiln/adapters/run.js";

import { shouldResume, shouldStandDown } from "@f10-io/kiln-supervision";
import { loadAndRenderPrompt } from "./orchestrate/index.js";
import type { OrchestrateTaskResult } from "./orchestrate/index.js";

import { OrchestrateError } from "./orchestrate/config.js";
import { attempt, finishPhase, nowDate } from "./OrchestrateServiceShared.js";
import { superviseFailedTask } from "./OrchestrateServiceSupervision.js";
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
    const retryPhase = context.forceImplementer
      ? "implementer"
      : context.retryRun?.meta?.phase;
    if (retryPhase === undefined || retryPhase === "implementer") {
      yield* runImplementer(context, sandbox);
    }
    const { review, noChanges } = yield* reviewOrchestration({
      context,
      sandbox,
      retryPhase,
    });
    return buildTaskResult(context, review, noChanges);
  });

/** What one attempt produced, and what the supervisor wants to happen next. */
export interface TaskOutcome {
  readonly result: OrchestrateTaskResult;
  /** The instructions to retry with, when the supervisor is confident. */
  readonly resume: string | undefined;
  /** The failed run whose checkpoint carries those instructions. */
  readonly retryRunId: string | undefined;
}

const failedResult = (
  context: TaskContext,
  error: OrchestrateError,
): OrchestrateTaskResult => ({
  task: context.task,
  status: "failed",
  review: "not reviewed",
  branch: context.task.branch,
  detail: error.message,
});

/**
 * The phase the deliverable stopped in, for a teardown that runs past its
 * bound. Runs are inserted in phase order, so the last one for this task is
 * the phase the transition is leaving.
 */
const lastPhase = (context: TaskContext): string =>
  [...(context.dashboard?.runs.values() ?? [])].findLast(
    (run) => run.meta?.taskKey === context.task.key,
  )?.meta?.phase ?? "review loop";

/**
 * Hand a failed deliverable to the supervisor while its sandbox is still open.
 *
 * The verdict does two things: it arms the retry by writing the resume
 * instructions onto the failed run's checkpoint, and it stands the orchestration
 * down when the failure is the harness's or the environment's rather than the
 * work's. A supervision failure is reported and otherwise ignored; it must never
 * replace the failure the deliverable already produced.
 */
const reportSupervisionError = (
  context: TaskContext,
  error: { readonly message: string },
): Effect.Effect<undefined> =>
  context.display
    .status(
      `Supervisor could not run for ${context.task.key}: ${error.message}`,
      "warn",
    )
    .pipe(Effect.as(undefined));

const withoutRetry = (result: OrchestrateTaskResult): TaskOutcome => ({
  result,
  resume: undefined,
  retryRunId: undefined,
});

const superviseResult = (
  context: TaskContext,
  sandbox: SandboxHandle,
  result: OrchestrateTaskResult,
): Effect.Effect<TaskOutcome, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    if (result.status === "completed" || !context.supervisor) {
      return withoutRetry(result);
    }
    const supervised = yield* superviseFailedTask({
      root: context.cwd,
      dashboard: context.dashboard,
      plan: context.plan,
      planTask: context.planTask,
      result,
      agentName: context.agent.name,
      workerModel: context.workerModel,
      supervisor: context.supervisor,
      supervisorModel: context.supervisorModel,
      cascade: context.cascade,
      sandbox,
      now: yield* nowDate,
    }).pipe(Effect.catchAll((error) => reportSupervisionError(context, error)));
    if (supervised === undefined) {
      return withoutRetry(result);
    }
    const { outcome, run } = supervised;
    if (shouldStandDown(outcome.verdict)) {
      context.state.supervisionHalt = `${outcome.verdict.class}: ${outcome.verdict.diagnosis} (case ${outcome.incidentPath})`;
    }
    const resume = shouldResume(outcome.verdict)
      ? outcome.verdict.resumeInstructions
      : undefined;
    return {
      result: {
        ...result,
        detail: `${result.detail ?? ""}\n\nSupervisor case ${outcome.incidentPath} — ${outcome.verdict.class} (${outcome.verdict.confidence}), ${outcome.verdict.recommendation}.`,
      },
      resume,
      retryRunId: resume === undefined ? undefined : run.runId,
    };
  });

const executeTask = (
  context: TaskContext,
): Effect.Effect<TaskOutcome, OrchestrateError, FileSystem.FileSystem> =>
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
    const work = Effect.gen(function* () {
      const result = yield* runTaskInSandbox(context, sandbox).pipe(
        Effect.catchAll((error) =>
          Effect.succeed(
            failedResult(
              context,
              new OrchestrateError({
                message: `${error.message}\n\nThe agent's work was kept in ${workspacePath}.`,
              }),
            ),
          ),
        ),
      );
      return yield* superviseResult(context, sandbox, result);
    });
    return yield* work.pipe(
      Effect.ensuring(
        closeSandbox(sandbox, {
          display: context.display,
          phase: lastPhase(context),
          task: context.task.key,
        }),
      ),
    );
  });

export const executeTaskSafely = (
  context: TaskContext,
): Effect.Effect<TaskOutcome, never, FileSystem.FileSystem> =>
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
          result: {
            task: context.task,
            status: "failed" as const,
            review: "not reviewed" as const,
            branch: context.task.branch,
            detail: error.message,
          },
          resume: undefined,
          retryRunId: undefined,
        };
      }),
    ),
  );
