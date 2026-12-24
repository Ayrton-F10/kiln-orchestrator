import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import type { PhaseKind } from "./dashboard/types.js";
import {
  describeError,
  loadAndRenderPrompt,
  OrchestrateError,
  parseReview,
  runPrAgentReview,
  runPrAgentReviewWithCascade,
} from "./orchestrate/index.js";
import type { OrchestrateTaskResult } from "./orchestrate/index.js";
import { readJjRevision } from "./orchestrate/jj.js";
import { finishPhase, finishReview } from "./OrchestrateServiceShared.js";
import type { ReviewVerdict, Tracking } from "./OrchestrateServiceShared.js";
import {
  runSandboxAgent,
  runTrackedRun,
  sharedPromptVars,
  trackerFor,
} from "./OrchestrateServiceSandbox.js";
import type {
  SandboxHandle,
  TaskContext,
} from "./OrchestrateServiceSandbox.js";

const reviewAgentOptions = (params: {
  readonly context: TaskContext;
  readonly phase: "reviewer" | "re-reviewer";
  readonly prompt: string;
  readonly tracking: Tracking;
}) => ({
  name: params.phase,
  maxIterations: 1,
  prompt: params.prompt,
  signal: params.context.signal,
  ...(params.tracking.bridge === undefined
    ? {}
    : { logging: params.tracking.bridge }),
});

export const runBuiltinReview = (params: {
  readonly context: TaskContext;
  readonly sandbox: SandboxHandle;
  readonly phase: "reviewer" | "re-reviewer";
}): Effect.Effect<ReviewVerdict, OrchestrateError, FileSystem.FileSystem> => {
  const { context, sandbox, phase } = params;
  return Effect.flatMap(
    loadAndRenderPrompt("review", sharedPromptVars(context)),
    (prompt) => {
      const tracking = trackerFor(context, sandbox)(phase);
      return runSandboxAgent({
        context,
        sandbox,
        role: "review",
        label: `${context.task.key}: reviewer failed`,
        options: reviewAgentOptions({ context, phase, prompt, tracking }),
      }).pipe(
        Effect.map((result) => {
          const parsed = parseReview(result.stdout);
          return {
            approved: parsed.approved,
            feedback: parsed.comments,
          };
        }),
        Effect.tap(() =>
          finishPhase({
            dashboard: context.dashboard,
            runId: tracking.runId,
            status: "completed",
          }),
        ),
        Effect.tapError((error) =>
          finishPhase({
            dashboard: context.dashboard,
            runId: tracking.runId,
            status: "failed",
            error: describeError(error),
          }),
        ),
      );
    },
  );
};

const runFixer = (
  context: TaskContext,
  sandbox: SandboxHandle,
  feedback: string,
): Effect.Effect<void, OrchestrateError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const prompt = yield* loadAndRenderPrompt("implement", {
      ...sharedPromptVars(context),
      FIX_SECTION: `## Reviewer feedback\n\n${feedback}\n\nAddress every point above in place before finishing.`,
    });
    const tracking = trackerFor(context, sandbox)("fixer");
    const fixing = context.dashboard?.runs.get(tracking.runId);
    if (fixing?.checkpoint !== undefined) {
      fixing.checkpoint = {
        ...fixing.checkpoint,
        feedback,
      };
    }
    yield* runTrackedRun({
      context,
      sandbox,
      tracking,
      name: "fixer",
      prompt,
      maxIterations: 1,
      label: "fix failed",
    });
  });

const prAgentRequest = (params: {
  readonly context: TaskContext;
  readonly sandbox: SandboxHandle;
  readonly attemptNumber: number;
  readonly reviewedRevision: string | undefined;
}) => {
  const { context, sandbox, attemptNumber, reviewedRevision } = params;
  return {
    cwd: context.cwd,
    worktreePath: sandbox.worktreePath,
    branch: context.task.branch,
    vcs: context.vcs,
    baseRef: sandbox.workspace?.baseRev ?? context.baseRef,
    reviewedRevision,
    orchestrationId: context.orchestrationId,
    taskKey: context.task.key,
    taskTitle: context.task.title,
    taskBody: context.task.body,
    acceptance: context.task.acceptance,
    attempt: attemptNumber,
    signal: context.signal,
  };
};

const runPrAgentReviewPhase = (params: {
  readonly context: TaskContext;
  readonly sandbox: SandboxHandle;
  readonly phase: "reviewer" | "re-reviewer";
  readonly attemptNumber: number;
  readonly reviewedRevision: string | undefined;
}): Effect.Effect<ReviewVerdict, OrchestrateError> => {
  const { context, sandbox, phase, attemptNumber, reviewedRevision } = params;
  const tracking = trackerFor(context, sandbox)(phase);
  const run = Effect.gen(function* () {
    const request = prAgentRequest({
      context,
      sandbox,
      attemptNumber,
      reviewedRevision,
    });
    const result =
      context.cascade === undefined
        ? yield* runPrAgentReview(request)
        : yield* runPrAgentReviewWithCascade({
            gateway: context.cascade,
            orchestrationId: context.orchestrationId,
            taskKey: context.task.key,
            request,
          });
    const entry = context.dashboard?.runs.get(tracking.runId);
    if (entry !== undefined) {
      entry.reportPath = result.reportPath;
      entry.partial = result.policy.partial;
    }
    return {
      approved: result.policy.approved,
      skipped: result.skipped,
      feedback: result.feedback,
    };
  });
  return finishReview({
    dashboard: context.dashboard,
    runId: tracking.runId,
    effect: run,
  });
};

const reviewAttempt = (params: {
  readonly context: TaskContext;
  readonly sandbox: SandboxHandle;
  readonly phase: "reviewer" | "re-reviewer";
  readonly attemptNumber: number;
}): Effect.Effect<ReviewVerdict, OrchestrateError, FileSystem.FileSystem> => {
  const { context, sandbox, phase, attemptNumber } = params;
  return Effect.gen(function* () {
    const reviewedRevision =
      sandbox.workspace === undefined
        ? undefined
        : yield* readJjRevision(sandbox.worktreePath);
    const review =
      context.reviewAgent === "pr-agent"
        ? yield* runPrAgentReviewPhase({
            context,
            sandbox,
            phase,
            attemptNumber,
            reviewedRevision,
          })
        : yield* runBuiltinReview({ context, sandbox, phase });
    if (
      review.approved &&
      reviewedRevision !== undefined &&
      reviewedRevision !== (yield* readJjRevision(sandbox.worktreePath))
    ) {
      const error = new OrchestrateError({
        message:
          "The deliverable changed during review. Retry review to verify the new revision.",
      });
      yield* finishPhase({
        dashboard: context.dashboard,
        runId: `${context.orchestrationId}:${phase}:${context.task.key}`,
        status: "failed",
        error: error.message,
      });
      return yield* error;
    }
    return { ...review, reviewedRevision };
  });
};

/** Reviewer, one bounded fix pass, then a re-review when changes were asked. */
export const reviewOrchestration = (params: {
  readonly context: TaskContext;
  readonly sandbox: SandboxHandle;
  readonly retryPhase: PhaseKind | undefined;
}): Effect.Effect<
  { review: ReviewVerdict; noChanges: boolean },
  OrchestrateError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const { context, sandbox, retryPhase } = params;
    const previousFeedback = context.retryRun?.checkpoint?.feedback;
    let review: ReviewVerdict =
      retryPhase === "fixer" || retryPhase === "re-reviewer"
        ? { approved: false, feedback: previousFeedback ?? "" }
        : yield* reviewAttempt({
            context,
            sandbox,
            phase: "reviewer",
            attemptNumber: 1,
          });
    const noChanges = review.skipped === true;
    if (!review.approved && !noChanges) {
      if (retryPhase !== "re-reviewer") {
        yield* runFixer(context, sandbox, review.feedback);
      }
      review = yield* reviewAttempt({
        context,
        sandbox,
        phase: "re-reviewer",
        attemptNumber: 2,
      });
    }
    return { review, noChanges };
  });

const reviewLabel = (
  review: ReviewVerdict,
): "not reviewed" | "approved" | "changes requested" => {
  if (review.skipped === true) {
    return "not reviewed";
  }
  return review.approved ? "approved" : "changes requested";
};

export const buildTaskResult = (
  context: TaskContext,
  review: ReviewVerdict,
  noChanges: boolean,
): OrchestrateTaskResult => ({
  task: context.task,
  status: review.approved || noChanges ? "completed" : "failed",
  review: reviewLabel(review),
  branch: context.task.branch,
  reviewSkipped: review.skipped === true,
  noChanges,
  reviewedRevision: review.approved ? review.reviewedRevision : undefined,
  detail: review.approved ? undefined : review.feedback,
});
