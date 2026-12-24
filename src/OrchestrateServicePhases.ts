import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { upsertPlanWorkGraph } from "./dashboard/work-graph-plan.js";
import type { OrchestrateError, PlanNode } from "./orchestrate/index.js";
import { runIntegration } from "./OrchestrateServiceIntegration.js";
import { declarePlan, resolveTasks } from "./OrchestrateServicePlan.js";
import type { PhasesParams, ResolvedPlan } from "./OrchestrateServicePlan.js";
import { finishOrchestration } from "./OrchestrateServiceShared.js";
import { runWaves } from "./OrchestrateServiceWaves.js";

const runMerger = (params: {
  readonly phases: PhasesParams;
  readonly resolved: ResolvedPlan;
  readonly integratedTasks: Set<string>;
  readonly wave: number;
}): Effect.Effect<void, OrchestrateError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { phases, resolved, integratedTasks, wave } = params;
    const completed = phases.state.results.filter(
      (result) =>
        result.status === "completed" && !integratedTasks.has(result.task.key),
    );
    if (completed.length === 0) {
      return;
    }
    yield* runIntegration({
      config: phases.config,
      cwd: phases.cwd,
      tasks: resolved.tasks,
      completed,
      bookmark: phases.bookmark,
      dashboard: phases.dashboard,
      display: phases.display,
      agent: phases.agent,
      cascade: phases.cascade,
      makeSandbox: phases.makeSandbox,
      orchestrationId: phases.orchestrationId,
      orchestrationName: phases.orchestrationName,
      wave,
      signal: phases.signal,
      state: phases.state,
      plan: resolved.plan,
      integratedTasks,
    });
  });

const recordPlanGraph = (
  params: PhasesParams,
  plan: ResolvedPlan["plan"],
  tree: readonly PlanNode[] | undefined,
): Effect.Effect<void, never, FileSystem.FileSystem> =>
  upsertPlanWorkGraph(params.cwd, plan, tree).pipe(
    Effect.catchAll((error) =>
      params.display.status(
        `Could not record the work graph: ${error.message}`,
        "warn",
      ),
    ),
  );

/**
 * Plan the orchestration, run its waves, integrate the results and hand the
 * dashboard back to the caller until it is closed.
 */
export const runOrchestrationPhases = (
  params: PhasesParams,
): Effect.Effect<void, OrchestrateError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { dashboard, signal, state } = params;
    const resumePlan =
      params.retryRun !== undefined && params.retryRun.meta?.phase !== "planner"
        ? dashboard.plans.get(params.orchestrationId)
        : undefined;
    const planned = yield* resolveTasks(params, resumePlan);
    if (planned === undefined || signal.aborted) {
      return;
    }
    const resolved = yield* declarePlan(params, planned.tasks, resumePlan);
    if (resumePlan === undefined) {
      yield* recordPlanGraph(params, resolved.plan, planned.tree);
    }
    const integratedTasks = new Set(resolved.plan.integratedTasks);
    yield* runWaves({
      phases: params,
      resolved,
      retry: {
        resuming: resumePlan !== undefined,
        taskKey: params.retryRun?.meta?.taskKey,
        phase: params.retryRun?.meta?.phase,
      },
      // Integrate each wave before the next one starts, so a dependent
      // deliverable forks from code that contains its dependencies.
      afterWave: (wave) =>
        runMerger({ phases: params, resolved, integratedTasks, wave }),
    });
    if (signal.aborted) {
      return;
    }
    yield* finishOrchestration({
      dashboard,
      state,
      orchestrationId: params.orchestrationId,
      signal,
      error: state.integrationError ?? state.supervisionHalt,
    });
    if (!params.attachedDashboard) {
      yield* params.display.status(
        "Press Ctrl+C to close the dashboard.",
        "info",
      );
      yield* params.waitForInterrupt;
    }
  });
