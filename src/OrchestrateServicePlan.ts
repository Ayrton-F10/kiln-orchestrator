import type { FileSystem } from "@effect/platform";
import { Effect, Schedule } from "effect";
import type {
  DashboardRun,
  OrchestrationPlan,
  SandcastleDashboard,
} from "./dashboard/types.js";
import {
  buildDeclaredPlan,
  fetchIssue,
  indexPlan,
} from "./OrchestrateServiceDeclaredPlan.js";
import type { DisplayService } from "./kiln/display/Display.js";
import {
  describeError,
  expandPlan,
  loadAndRenderPrompt,
  OrchestrateError,
  parsePlan,
  planOrchestrationWaves,
  planSchema,
  withCascadeAgent,
} from "./orchestrate/index.js";
import type {
  CascadeGateway,
  OrchestrateConfig,
  OrchestrateTask,
  PlanNode,
} from "./orchestrate/index.js";

import {
  attempt,
  finishPhase,
  nowDate,
  openBrowser,
  trackPhase,
} from "./OrchestrateServiceShared.js";
import type {
  OrchestrationState,
  Tracking,
} from "./OrchestrateServiceShared.js";

import type {
  Agent,
  MakeSandbox,
  SandboxProviderFactory,
} from "./OrchestrateServiceSandbox.js";
import { Output, run } from "./kiln/adapters/run.js";

export interface PhasesParams {
  readonly cwd: string;
  readonly taskFile: string;
  readonly config: OrchestrateConfig;
  readonly taskDocument: string;
  readonly directTask: OrchestrateTask | undefined;
  readonly bookmark: string | undefined;
  readonly dashboard: SandcastleDashboard;
  readonly display: DisplayService;
  readonly agent: Agent;
  readonly cascade: CascadeGateway | undefined;
  readonly makeSandbox: MakeSandbox;
  readonly orchestrationId: string;
  readonly orchestrationName: string;
  readonly baseRef: string;
  readonly signal: AbortSignal;
  readonly state: OrchestrationState;
  /** Whether the CLI already owns an externally supplied dashboard. */
  readonly attachedDashboard: boolean;
  readonly retryRun: DashboardRun | undefined;
  readonly issueRef: string | undefined;
  readonly waitForInterrupt: Effect.Effect<void>;
}

export interface ResolvedPlan {
  readonly tasks: readonly OrchestrateTask[];
  readonly plan: OrchestrationPlan;
  readonly waves: readonly (readonly OrchestrateTask[])[];
  readonly taskIndexByKey: ReadonlyMap<string, number>;
  readonly waveByKey: ReadonlyMap<string, number>;
}

/** The deliverables to run and, for a fresh plan, the tree they came from. */
export interface PlannedTasks {
  readonly tasks: readonly OrchestrateTask[];
  readonly tree: readonly PlanNode[] | undefined;
}

const plannerRun = (params: {
  readonly phases: PhasesParams;
  readonly tracking: Tracking;
  readonly sandbox: SandboxProviderFactory;
  readonly prompt: string;
}) => {
  const { phases, tracking, sandbox, prompt } = params;
  return withCascadeAgent({
    gateway: phases.cascade,
    baseAgent: phases.agent,
    role: "plan",
    orchestrationId: phases.orchestrationId,
    use: (agent) =>
      attempt("Planner failed", () =>
        run({
          agent,
          sandbox,
          cwd: phases.cwd,
          vcs: phases.config.vcs,
          name: "planner",
          maxIterations: 1,
          prompt,
          signal: phases.signal,
          output: Output.object({ tag: "plan", schema: planSchema }),
          ...(tracking.bridge === undefined
            ? {}
            : { logging: tracking.bridge }),
        }),
      ),
  });
};

const runPlanner = (params: {
  readonly phases: PhasesParams;
  readonly tracking: Tracking;
  readonly sandbox: SandboxProviderFactory;
  readonly prompt: string;
}): Effect.Effect<
  readonly PlanNode[],
  OrchestrateError,
  FileSystem.FileSystem
> => {
  const { phases, tracking } = params;
  // Retry with a fresh session: `Output.object.maxRetries` resumes the failed
  // session, which standalone agents do not persist. Re-running the planner is
  // the same cost and works for every provider.
  return Effect.retry(plannerRun(params), Schedule.recurs(2)).pipe(
    Effect.tap(() =>
      finishPhase({
        dashboard: phases.dashboard,
        runId: tracking.runId,
        status: "completed",
      }),
    ),
    Effect.tapError((error) =>
      finishPhase({
        dashboard: phases.dashboard,
        runId: tracking.runId,
        status: "failed",
        error: describeError(error),
      }),
    ),
    Effect.flatMap((planResult) =>
      Effect.try({
        try: () => parsePlan(planResult.output),
        catch: (error) =>
          new OrchestrateError({
            message: `Invalid plan: ${describeError(error)}`,
          }),
      }),
    ),
  );
};

const planWithAgent = (
  params: PhasesParams,
): Effect.Effect<
  readonly PlanNode[] | undefined,
  OrchestrateError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const tracking = trackPhase(params.dashboard, {
      orchestrationId: params.orchestrationId,
      orchestrationName: params.orchestrationName,
      phase: "planner",
    });
    const sandbox = yield* params.makeSandbox();
    const prompt = yield* loadAndRenderPrompt("plan", {
      TASK_FILE: params.taskFile,
      TASK_DOCUMENT: params.taskDocument,
      REPO_CONTEXT: `Repository path: ${params.cwd}`,
      VCS: params.config.vcs,
    });
    if (params.signal.aborted) {
      return undefined;
    }
    return yield* runPlanner({ phases: params, tracking, sandbox, prompt });
  });

/** Pick the deliverables to run: resumed plan, direct task, or a fresh plan. */
export const resolveTasks = (
  params: PhasesParams,
  resumePlan: OrchestrationPlan | undefined,
): Effect.Effect<
  PlannedTasks | undefined,
  OrchestrateError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const { dashboard, display, signal } = params;
    if (!params.attachedDashboard) {
      yield* display.status(`Dashboard: ${dashboard.url}`, "info");
      yield* openBrowser(dashboard.url);
    }
    if (signal.aborted) {
      return undefined;
    }
    if (resumePlan !== undefined) {
      return { tasks: resumePlan.tasks, tree: undefined };
    }
    if (params.directTask !== undefined) {
      return { tasks: [params.directTask], tree: undefined };
    }
    yield* display.status("Planning the task document...", "info");
    if (signal.aborted) {
      return undefined;
    }
    const tree = yield* planWithAgent(params);
    return tree === undefined ? undefined : { tasks: expandPlan(tree), tree };
  });

/** Declare the orchestration in the dashboard and return its indexed plan. */
export const declarePlan = (
  params: PhasesParams,
  tasks: readonly OrchestrateTask[],
  resumePlan: OrchestrationPlan | undefined,
): Effect.Effect<ResolvedPlan, OrchestrateError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    if (params.bookmark !== undefined && tasks.length !== 1) {
      return yield* new OrchestrateError({
        message: "An integration bookmark requires a single deliverable.",
      });
    }
    const waves = yield* Effect.try({
      try: () => planOrchestrationWaves(tasks, params.config.agents),
      catch: (error) =>
        new OrchestrateError({
          message: `Invalid dependency graph: ${describeError(error)}`,
        }),
    });
    yield* params.display.status(
      `Plan: ${tasks.length} deliverable(s) in ${waves.length} wave(s).`,
      "success",
    );
    const { taskIndexByKey, waveByKey } = indexPlan(tasks, waves);
    const issueRef = resumePlan === undefined ? params.issueRef : undefined;
    const issue =
      issueRef === undefined
        ? undefined
        : yield* fetchIssue(params.cwd, issueRef);
    const plan =
      resumePlan ??
      buildDeclaredPlan({
        tasks,
        orchestrationId: params.orchestrationId,
        orchestrationName: params.orchestrationName,
        issueRef,
        issue,
        directTask: params.directTask,
        waveByKey,
        createdAt: (yield* nowDate).toISOString(),
      });
    if (resumePlan !== undefined) {
      resumePlan.outcome = undefined;
    }
    params.dashboard.declarePlan(plan);
    params.state.declaredPlan = plan;
    return { tasks, plan, waves, taskIndexByKey, waveByKey };
  });
