import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import type { DisplayService } from "./kiln/display/Display.js";
import type {
  OrchestrationPlan,
  SandcastleDashboard,
} from "./dashboard/types.js";
import {
  describeError,
  loadAndRenderPrompt,
  OrchestrateError,
  withCascadeAgent,
} from "./orchestrate/index.js";
import type {
  CascadeGateway,
  OrchestrateTask,
  OrchestrateTaskResult,
} from "./orchestrate/index.js";

import { integrateReviewedJjTask } from "./orchestrate/jj.js";
import {
  attempt,
  finishPhase,
  trackPhase,
} from "./OrchestrateServiceShared.js";
import type {
  OrchestrationState,
  Tracking,
} from "./OrchestrateServiceShared.js";

import type { Agent, MakeSandbox } from "./OrchestrateServiceSandbox.js";
import { run } from "./kiln/adapters/run.js";

const mergePromptInput = (
  completed: readonly OrchestrateTaskResult[],
  vcs: "git" | "jj",
) => ({
  BRANCHES: completed.map((result) => `- ${result.branch}`).join("\n"),
  TASKS: completed
    .map((result) => `- ${result.task.key}: ${result.task.title}`)
    .join("\n"),
  VCS: vcs,
});

export interface IntegrationParams {
  readonly config: { readonly vcs: "git" | "jj" };
  readonly cwd: string;
  readonly tasks: readonly OrchestrateTask[];
  readonly completed: readonly OrchestrateTaskResult[];
  readonly bookmark: string | undefined;
  readonly dashboard: SandcastleDashboard;
  readonly display: DisplayService;
  readonly agent: Agent;
  readonly cascade: CascadeGateway | undefined;
  readonly makeSandbox: MakeSandbox;
  readonly orchestrationId: string;
  readonly orchestrationName: string;
  /** The wave being integrated, so each wave's merger has its own run. */
  readonly wave: number;
  readonly signal: AbortSignal;
  readonly state: OrchestrationState;
  readonly plan: OrchestrationPlan;
  readonly integratedTasks: Set<string>;
}

/** Publish a wave's single reviewed jj revision without invoking the merger. */
const tryJjIntegration = (
  params: IntegrationParams,
): Effect.Effect<boolean, OrchestrateError> =>
  Effect.gen(function* () {
    const { config, cwd, completed, bookmark } = params;
    const single = completed.length === 1 ? completed[0] : undefined;
    if (config.vcs !== "jj" || single?.reviewedRevision === undefined) {
      return false;
    }
    const applied = yield* integrateReviewedJjTask({
      cwd,
      revision: single.reviewedRevision,
      bookmark,
    });
    if (applied) {
      return true;
    }
    if (bookmark !== undefined) {
      return yield* new OrchestrateError({
        message:
          "The Jujutsu target changed since review. Restore the original integration base and retry to publish the reviewed bookmark.",
      });
    }
    return false;
  });

const runMergerAgent = (
  params: IntegrationParams,
  tracking: Tracking,
): Effect.Effect<void, OrchestrateError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { config, cwd, completed } = params;
    const mergerSandbox = yield* params.makeSandbox();
    const mergePrompt = yield* loadAndRenderPrompt(
      "merge",
      mergePromptInput(completed, config.vcs),
    );
    if (params.signal.aborted) {
      return;
    }
    yield* withCascadeAgent({
      gateway: params.cascade,
      baseAgent: params.agent,
      role: "implement",
      orchestrationId: params.orchestrationId,
      use: (agent) =>
        attempt("Integration failed", () =>
          run({
            agent,
            sandbox: mergerSandbox,
            cwd,
            vcs: config.vcs,
            name: "merger",
            maxIterations: 1,
            prompt: mergePrompt,
            signal: params.signal,
            ...(tracking.bridge === undefined
              ? {}
              : { logging: tracking.bridge }),
          }),
        ),
    });
  });

const integrate = (
  params: IntegrationParams,
  tracking: Tracking,
): Effect.Effect<void, OrchestrateError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const handled = yield* tryJjIntegration(params);
    if (handled) {
      return;
    }
    if (params.bookmark !== undefined) {
      return yield* new OrchestrateError({
        message:
          "The task has no approved revision for the requested bookmark.",
      });
    }
    yield* runMergerAgent(params, tracking);
  });

const mergerTracking = (params: IntegrationParams): Tracking =>
  trackPhase(params.dashboard, {
    orchestrationId: params.orchestrationId,
    orchestrationName: params.orchestrationName,
    phase: "merger",
    wave: params.wave,
  });

/**
 * Integrate the completed deliverables into the target branch. Failures are
 * recorded on the state and reported, so the orchestration can still finish.
 */
export const runIntegration = (
  params: IntegrationParams,
): Effect.Effect<void, never, FileSystem.FileSystem> => {
  const tracking = mergerTracking(params);
  return integrate(params, tracking).pipe(
    Effect.tap(() =>
      finishPhase({
        dashboard: params.dashboard,
        runId: tracking.runId,
        status: "completed",
      }),
    ),
    Effect.tapError((error) =>
      finishPhase({
        dashboard: params.dashboard,
        runId: tracking.runId,
        status: "failed",
        error: describeError(error),
      }),
    ),
    Effect.tap(() => {
      for (const result of params.completed) {
        params.integratedTasks.add(result.task.key);
      }
      params.plan.integratedTasks = [...params.integratedTasks];
      return params.display.status("Integration complete.", "success");
    }),
    Effect.catchAll((error) => {
      params.state.integrationError = error.message;
      return params.display.status(error.message, "warn");
    }),
    Effect.asVoid,
  );
};
