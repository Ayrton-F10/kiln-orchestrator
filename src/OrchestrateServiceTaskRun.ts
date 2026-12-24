/**
 * Running one deliverable, including the supervisor's automatic retry.
 *
 * A high-confidence deliverable verdict is the one case where the supervisor
 * both diagnoses and acts: the failed workspace is reopened, the implementer
 * runs again with the resume instructions, and the normal review loop decides.
 * The retry is bounded to one per deliverable, and never happens when another
 * failure has already stood the orchestration down.
 */

import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import type { DashboardRun, OrchestrationPlanTask } from "./dashboard/types.js";
import type {
  OrchestrateTask,
  OrchestrateTaskResult,
} from "./orchestrate/index.js";
import type { PhasesParams, ResolvedPlan } from "./OrchestrateServicePlan.js";
import type { TaskContext } from "./OrchestrateServiceSandbox.js";
import { nowDate } from "./OrchestrateServiceShared.js";
import { executeTaskSafely } from "./OrchestrateServiceTask.js";
import type { TaskOutcome } from "./OrchestrateServiceTask.js";

export const recordResult = (params: {
  readonly phases: PhasesParams;
  readonly planned: ReadonlyMap<string, OrchestrationPlanTask>;
  readonly result: OrchestrateTaskResult;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const { phases, planned, result } = params;
    if (phases.signal.aborted) {
      return;
    }
    const task = planned.get(result.task.key);
    if (task === undefined) {
      return;
    }
    task.outcome = {
      status: result.status,
      review: result.reviewSkipped === true ? "skipped" : result.review,
      noChanges: result.noChanges,
      reviewedRevision: result.reviewedRevision,
      detail: result.detail,
    };
    phases.dashboard.publish({
      type: "task_finished",
      runId: `${phases.orchestrationId}:task:${task.key}`,
      timestamp: yield* nowDate,
    });
  });

const taskContext = (params: {
  readonly phases: PhasesParams;
  readonly resolved: ResolvedPlan;
  readonly task: OrchestrateTask;
  readonly baseRef: string;
  readonly retryRunOverride?: DashboardRun;
  readonly forceImplementer?: boolean;
}): TaskContext => {
  const { phases, resolved, task, baseRef } = params;
  const retryTaskKey = phases.retryRun?.meta?.taskKey;
  return {
    task,
    cwd: phases.cwd,
    vcs: phases.config.vcs,
    agent: phases.agent,
    cascade: phases.cascade,
    makeSandbox: phases.makeSandbox,
    maxIterations: phases.config.maxIterations,
    reviewAgent: phases.config.reviewAgent,
    orchestrationId: phases.orchestrationId,
    orchestrationName: phases.orchestrationName,
    wave: resolved.waveByKey.get(task.key) ?? 1,
    taskIndex: resolved.taskIndexByKey.get(task.key) ?? 1,
    baseRef,
    signal: phases.signal,
    dashboard: phases.dashboard,
    display: phases.display,
    state: phases.state,
    plan: resolved.plan,
    planTask: resolved.plan.tasks.find((item) => item.key === task.key),
    supervisor: phases.config.supervisor,
    supervisorModel: phases.config.supervisorModel,
    workerModel: phases.config.model,
    forceImplementer: params.forceImplementer === true,
    retryRun:
      params.retryRunOverride ??
      (task.key === retryTaskKey ? phases.retryRun : undefined),
  };
};

/** Run a deliverable, and once more when the supervisor is confident it can be finished. */
export const runTaskWithSupervisor = (params: {
  readonly phases: PhasesParams;
  readonly resolved: ResolvedPlan;
  readonly planned: ReadonlyMap<string, OrchestrationPlanTask>;
  readonly task: OrchestrateTask;
  readonly baseRef: string;
}): Effect.Effect<TaskOutcome, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { phases, resolved, planned, task, baseRef } = params;
    const first = yield* executeTaskSafely(
      taskContext({ phases, resolved, task, baseRef }),
    );
    yield* recordResult({ phases, planned, result: first.result });
    if (
      first.resume === undefined ||
      first.retryRunId === undefined ||
      phases.state.supervisionHalt !== undefined
    ) {
      return first;
    }
    const retryRun = phases.dashboard.runs.get(first.retryRunId);
    if (retryRun === undefined) {
      return first;
    }
    yield* phases.display.status(
      `Supervisor is resuming ${task.key} with new instructions.`,
      "warn",
    );
    const second = yield* executeTaskSafely(
      taskContext({
        phases,
        resolved,
        task,
        baseRef,
        retryRunOverride: retryRun,
        forceImplementer: true,
      }),
    );
    yield* recordResult({ phases, planned, result: second.result });
    return second;
  });
