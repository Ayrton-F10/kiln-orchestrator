import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import type {
  OrchestrationPlanTask,
  OrchestrationTaskOutcome,
  PhaseKind,
} from "./dashboard/types.js";
import {
  describeError,
  hostGit,
  OrchestrateError,
} from "./orchestrate/index.js";
import type {
  OrchestrateTask,
  OrchestrateTaskResult,
} from "./orchestrate/index.js";
import { nowDate } from "./OrchestrateServiceShared.js";
import type { PhasesParams, ResolvedPlan } from "./OrchestrateServicePlan.js";
import type { TaskContext } from "./OrchestrateServiceSandbox.js";
import { executeTaskSafely } from "./OrchestrateServiceTask.js";

export interface RetrySelection {
  readonly resuming: boolean;
  readonly taskKey: string | undefined;
  readonly phase: PhaseKind | undefined;
}

/** The base a wave's worktrees should fork from, after earlier integration. */
const currentBaseRef = (
  phases: PhasesParams,
): Effect.Effect<string, OrchestrateError> =>
  phases.config.vcs === "git"
    ? hostGit(["rev-parse", "HEAD"], phases.cwd).pipe(
        Effect.map((sha) => sha.trim()),
        Effect.mapError(
          (error) =>
            new OrchestrateError({
              message: `Could not read HEAD: ${describeError(error)}`,
            }),
        ),
      )
    : Effect.succeed(phases.baseRef);

const shouldRunTask = (
  task: OrchestrateTask,
  outcome: OrchestrationTaskOutcome | undefined,
  retry: RetrySelection,
): boolean => {
  if (!retry.resuming) {
    return true;
  }
  if (retry.taskKey === task.key) {
    return true;
  }
  return retry.phase !== "merger" && outcome?.status === "blocked";
};

const resultFromOutcome = (
  task: OrchestrateTask,
  outcome: OrchestrationTaskOutcome,
): OrchestrateTaskResult => ({
  task,
  branch: task.branch,
  status: outcome.status,
  review: outcome.review === "skipped" ? "not reviewed" : outcome.review,
  reviewSkipped: outcome.review === "skipped",
  noChanges: outcome.noChanges,
  reviewedRevision: outcome.reviewedRevision,
  detail: outcome.detail,
});

const blockedResult = (task: OrchestrateTask): OrchestrateTaskResult => ({
  task,
  status: "blocked",
  review: "not reviewed",
  branch: task.branch,
  detail: "A dependency failed.",
});

const recordResult = (params: {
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
}): TaskContext => {
  const { phases, resolved, task, baseRef } = params;
  const retryTaskKey = phases.retryRun?.meta?.taskKey;
  return {
    task,
    cwd: phases.cwd,
    vcs: phases.config.vcs,
    agent: phases.agent,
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
    retryRun: task.key === retryTaskKey ? phases.retryRun : undefined,
  };
};

/** Record the wave's already-settled tasks and return the ones still to run. */
const collectPending = (params: {
  readonly phases: PhasesParams;
  readonly planned: ReadonlyMap<string, OrchestrationPlanTask>;
  readonly wave: readonly OrchestrateTask[];
  readonly retry: RetrySelection;
  readonly failed: Set<string>;
}): OrchestrateTask[] => {
  const { phases, planned, wave, retry, failed } = params;
  const pending: OrchestrateTask[] = [];
  for (const task of wave) {
    const outcome = planned.get(task.key)?.outcome;
    if (shouldRunTask(task, outcome, retry)) {
      pending.push(task);
      continue;
    }
    if (outcome === undefined) {
      continue;
    }
    if (outcome.status !== "completed") {
      failed.add(task.key);
    }
    phases.state.results.push(resultFromOutcome(task, outcome));
  }
  return pending;
};

/** Block deliverables whose dependencies failed, before anything runs. */
const blockPending = (params: {
  readonly phases: PhasesParams;
  readonly planned: ReadonlyMap<string, OrchestrationPlanTask>;
  readonly pending: readonly OrchestrateTask[];
  readonly failed: Set<string>;
}): Effect.Effect<readonly OrchestrateTask[]> =>
  Effect.gen(function* () {
    const { phases, planned, pending, failed } = params;
    const blocked = pending.filter((task) =>
      task.dependsOn.some((dependency) => failed.has(dependency)),
    );
    for (const task of blocked) {
      const result = blockedResult(task);
      phases.state.results.push(result);
      yield* recordResult({ phases, planned, result });
      phases.dashboard.blockTask(phases.orchestrationId, task.key);
      // Propagate the block: anything depending on a blocked deliverable
      // must not be scheduled in a later wave.
      failed.add(task.key);
    }
    return blocked;
  });

const settleReady = (params: {
  readonly phases: PhasesParams;
  readonly resolved: ResolvedPlan;
  readonly planned: ReadonlyMap<string, OrchestrationPlanTask>;
  readonly ready: readonly OrchestrateTask[];
  readonly failed: Set<string>;
  readonly baseRef: string;
}): Effect.Effect<void, OrchestrateError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { phases, resolved, planned, ready, failed, baseRef } = params;
    for (const task of ready) {
      const entry = planned.get(task.key);
      if (entry !== undefined) {
        entry.blocked = false;
        entry.outcome = undefined;
      }
    }
    const settled = yield* Effect.forEach(
      ready,
      (task) =>
        executeTaskSafely(
          taskContext({ phases, resolved, task, baseRef }),
        ).pipe(
          Effect.tap((result) => recordResult({ phases, planned, result })),
        ),
      { concurrency: phases.config.agents },
    );
    for (const result of settled) {
      phases.state.results.push(result);
      if (result.status !== "completed") {
        failed.add(result.task.key);
      }
    }
  });

const runWave = (params: {
  readonly phases: PhasesParams;
  readonly resolved: ResolvedPlan;
  readonly wave: readonly OrchestrateTask[];
  readonly retry: RetrySelection;
  readonly failed: Set<string>;
  readonly baseRef: string;
}): Effect.Effect<void, OrchestrateError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { phases, resolved, wave, retry, failed, baseRef } = params;
    const planned = new Map(
      resolved.plan.tasks.map((task) => [task.key, task]),
    );
    const pending = collectPending({ phases, planned, wave, retry, failed });
    const blocked = yield* blockPending({
      phases,
      planned,
      pending,
      failed,
    });
    const ready = pending.filter((task) => !blocked.includes(task));
    yield* settleReady({
      phases,
      resolved,
      planned,
      ready,
      failed,
      baseRef,
    });
  });

export const runWaves = (params: {
  readonly phases: PhasesParams;
  readonly resolved: ResolvedPlan;
  readonly retry: RetrySelection;
  readonly afterWave: () => Effect.Effect<
    void,
    OrchestrateError,
    FileSystem.FileSystem
  >;
}): Effect.Effect<void, OrchestrateError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { phases, resolved, retry, afterWave } = params;
    const { baseRef: startBaseRef } = phases;
    const failed = new Set<string>();
    let baseRef = startBaseRef;
    for (const wave of resolved.waves) {
      if (
        phases.signal.aborted ||
        phases.state.integrationError !== undefined
      ) {
        return;
      }
      yield* runWave({ phases, resolved, wave, retry, failed, baseRef });
      if (phases.signal.aborted) {
        return;
      }
      yield* afterWave();
      if (
        phases.signal.aborted ||
        phases.state.integrationError !== undefined
      ) {
        return;
      }
      baseRef = yield* currentBaseRef(phases);
    }
  });
