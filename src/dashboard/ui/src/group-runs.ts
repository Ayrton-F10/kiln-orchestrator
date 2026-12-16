import { buildGroup, phasesOf } from "./group-runs-build.js";
import { earliestStart } from "./group-runs-status.js";
import type { OrchestrationGroupModel } from "./group-runs-build.js";
import type {
  DashboardRun,
  OrchestrationHistory,
  OrchestrationPlan,
} from "./types.js";

export { PHASE_LABEL, PHASE_ORDER } from "./group-runs-build.js";
export type {
  ChipStatus,
  OrchestrationGroupModel,
  PhaseChipModel,
  TaskRowModel,
} from "./group-runs-build.js";

export interface GroupedRuns {
  readonly orchestrations: readonly OrchestrationGroupModel[];
  readonly standalone: readonly DashboardRun[];
}

interface RunPartition {
  readonly byOrchestration: Map<string, DashboardRun[]>;
  readonly standalone: DashboardRun[];
}

const partitionRuns = (runs: readonly DashboardRun[]): RunPartition => {
  const byOrchestration = new Map<string, DashboardRun[]>();
  const standalone: DashboardRun[] = [];
  for (const run of runs) {
    const id = run.meta?.orchestrationId;
    if (id === undefined) {
      standalone.push(run);
      continue;
    }
    const existing = byOrchestration.get(id) ?? [];
    existing.push(run);
    byOrchestration.set(id, existing);
  }
  return { byOrchestration, standalone };
};

/**
 * Rebuild a plan for runs whose plan was never persisted (older state, or a
 * plan declared after the run): derive tasks and phases from run metadata.
 */
const planFromRuns = (
  orchestrationId: string,
  runs: readonly DashboardRun[],
): OrchestrationPlan => {
  const [first] = runs;
  const byTask = new Map<string, DashboardRun[]>();
  const globalRuns: DashboardRun[] = [];
  for (const run of runs) {
    const key = run.meta?.taskKey;
    if (key === undefined) {
      globalRuns.push(run);
      continue;
    }
    const existing = byTask.get(key) ?? [];
    existing.push(run);
    byTask.set(key, existing);
  }
  return {
    orchestrationId,
    displayId: first?.orchestrationDisplayId,
    name: first?.meta?.orchestrationName ?? orchestrationId,
    ...(first?.issueRef === undefined ? {} : { issueRef: first.issueRef }),
    ...(first?.issue === undefined ? {} : { issue: first.issue }),
    createdAt: earliestStart(runs) ?? new Date().toISOString(),
    globalPhases: phasesOf(globalRuns),
    taskPhases: [],
    tasks: [...byTask.entries()].map(([key, taskRuns]) => {
      const meta = taskRuns[0]?.meta;
      return {
        key,
        title: meta?.taskTitle ?? key,
        body: "",
        branch: "",
        acceptance: [],
        dependsOn: [],
        index: meta?.taskIndex ?? 1,
        wave: meta?.wave ?? 1,
      };
    }),
  };
};

/** Derive a plan from run metadata, then build the group from it. */
const buildSyntheticGroup = (
  orchestrationId: string,
  runs: readonly DashboardRun[],
): OrchestrationGroupModel => {
  const [first] = runs;
  const group = buildGroup(planFromRuns(orchestrationId, runs), runs);
  return { ...group, displayId: first?.orchestrationDisplayId };
};

/**
 * Merge plans and runs into orchestration groups plus the runs that belong to
 * no orchestration. Pure: the UI re-runs it on every state update.
 */
export const groupRuns = (
  runs: readonly DashboardRun[],
  plans: readonly OrchestrationPlan[],
  history: readonly OrchestrationHistory[] = [],
): GroupedRuns => {
  const { byOrchestration, standalone } = partitionRuns(runs);
  const seen = new Set<string>();
  const orchestrations: OrchestrationGroupModel[] = [];
  for (const plan of plans) {
    seen.add(plan.orchestrationId);
    const orchestrationRuns = byOrchestration.get(plan.orchestrationId) ?? [];
    orchestrations.push(buildGroup(plan, orchestrationRuns));
  }
  for (const [id, orchestrationRuns] of byOrchestration) {
    if (seen.has(id)) {
      continue;
    }
    orchestrations.push(buildSyntheticGroup(id, orchestrationRuns));
  }
  const historyById = new Map(
    history.map((entry) => [entry.orchestrationId, entry]),
  );
  const attachHistory = (
    group: OrchestrationGroupModel,
  ): OrchestrationGroupModel => ({
    ...group,
    history: historyById.get(group.orchestrationId),
  });
  return {
    orchestrations: orchestrations.map((group) => attachHistory(group)),
    standalone,
  };
};
