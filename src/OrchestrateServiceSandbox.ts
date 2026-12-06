import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import type { createSandbox } from "./createSandbox.js";
import type {
  DashboardRun,
  OrchestrationPlan,
  OrchestrationPlanTask,
  PhaseKind,
  SandcastleDashboard,
} from "./dashboard/types.js";
import type { DisplayService } from "./Display.js";
import { describeError, OrchestrateError } from "./orchestrate/index.js";
import type {
  makeAgentProvider,
  makeSandboxProvider,
  OrchestrateTask,
  ReviewAgent,
} from "./orchestrate/index.js";
import {
  attempt,
  finishPhase,
  trackPhase,
} from "./OrchestrateServiceShared.js";
import type {
  OrchestrationState,
  PhaseTask,
  Tracking,
} from "./OrchestrateServiceShared.js";

export type Agent = ReturnType<typeof makeAgentProvider>;
export type SandboxProviderFactory = ReturnType<typeof makeSandboxProvider>;
export type MakeSandbox = () => Effect.Effect<
  SandboxProviderFactory,
  OrchestrateError
>;
export type SandboxHandle = Awaited<ReturnType<typeof createSandbox>>;

export interface TaskContext {
  readonly task: OrchestrateTask;
  readonly cwd: string;
  readonly vcs: "git" | "jj";
  readonly agent: Agent;
  readonly makeSandbox: MakeSandbox;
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
  readonly dashboard: SandcastleDashboard | undefined;
  readonly display: DisplayService;
  readonly state: OrchestrationState;
  readonly plan: OrchestrationPlan;
  readonly planTask: OrchestrationPlanTask | undefined;
  /** Whether a failed deliverable is handed to the supervisor. */
  readonly supervisor: boolean;
  /** Configured supervisor model; empty means "derive from the worker". */
  readonly supervisorModel: string;
  readonly workerModel: string;
  /** Run the implementer even when the retried phase was a later one. */
  readonly forceImplementer: boolean;
  readonly retryRun?: DashboardRun;
}

export const closeSandbox = (sandbox: SandboxHandle): Effect.Effect<void> =>
  Effect.tryPromise({
    try: () => sandbox.close(),
    catch: (error) =>
      new OrchestrateError({
        message: `Could not close workspace: ${describeError(error)}`,
      }),
  }).pipe(Effect.ignore);

const acceptanceList = (task: OrchestrateTask): string =>
  task.acceptance.length === 0
    ? "- No explicit criteria were supplied; use the deliverable brief."
    : task.acceptance.map((item) => `- ${item}`).join("\n");

const taskPhaseFor = (context: TaskContext): PhaseTask => ({
  key: context.task.key,
  title: context.task.title,
  wave: context.wave,
  index: context.taskIndex,
});

/** Prompt variables shared by the implementer and the reviewer. */
export const sharedPromptVars = (
  context: TaskContext,
): Record<string, string> => ({
  TASK_KEY: context.task.key,
  TASK_TITLE: context.task.title,
  TASK_BODY: context.task.body,
  ACCEPTANCE: acceptanceList(context.task),
  BRANCH: context.task.branch,
  VCS: context.vcs,
});

/** Track a phase and record the workspace needed to retry it. */
export const trackerFor =
  (context: TaskContext, sandbox: SandboxHandle) =>
  (phase: PhaseKind): Tracking => {
    const tracking = trackPhase(context.dashboard, {
      orchestrationId: context.orchestrationId,
      orchestrationName: context.orchestrationName,
      phase,
      task: taskPhaseFor(context),
    });
    const entry = context.dashboard?.runs.get(tracking.runId);
    if (entry !== undefined) {
      entry.checkpoint = {
        workspace: sandbox.workspace,
        baseRef: context.baseRef,
      };
    }
    return tracking;
  };

export const runTrackedRun = (params: {
  readonly context: TaskContext;
  readonly sandbox: SandboxHandle;
  readonly tracking: Tracking;
  readonly name: "implementer" | "fixer";
  readonly prompt: string;
  readonly maxIterations: number;
  readonly label: string;
}): Effect.Effect<void, OrchestrateError, FileSystem.FileSystem> => {
  const { context, sandbox, tracking, name, prompt, maxIterations, label } =
    params;
  return attempt(`${context.task.key}: ${label}`, () =>
    sandbox.run({
      name,
      maxIterations,
      agent: context.agent,
      prompt,
      signal: context.signal,
      ...(tracking.bridge === undefined ? {} : { logging: tracking.bridge }),
    }),
  ).pipe(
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
    Effect.asVoid,
  );
};
