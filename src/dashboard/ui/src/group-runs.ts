import type {
  DashboardRun,
  Issue,
  OrchestrationHistory,
  OrchestrationOutcome,
  OrchestrationPlan,
  OrchestrationTaskOutcome,
  OrchestrationPlanTask,
  PhaseKind,
  RunStatus,
} from "./types.js";

/** Chip states. `blocked` is a plan state, never a live run state. */
export type ChipStatus = RunStatus | "blocked";

/** The fixed structural order of phases, regardless of when they run. */
export const PHASE_ORDER: readonly PhaseKind[] = [
  "planner",
  "implementer",
  "reviewer",
  "fixer",
  "re-reviewer",
  "merger",
];

/** Human-readable names for each structural phase. */
export const PHASE_LABEL: Record<PhaseKind, string> = {
  planner: "Planner",
  implementer: "Implementer",
  reviewer: "Reviewer",
  fixer: "Fixer",
  "re-reviewer": "Re-reviewer",
  merger: "Merger",
};

/** One chip in a phase cluster. */
export interface PhaseChipModel {
  readonly phase: PhaseKind;
  readonly label: string;
  readonly status: ChipStatus;
  /** The run this chip selects, when the phase started. */
  readonly runId?: string;
  /** The review saw only part of the diff. */
  readonly partial?: boolean;
  readonly error?: string;
}

/** One deliverable row under an orchestration. */
export interface TaskRowModel {
  readonly key: string;
  readonly title: string;
  readonly body: string;
  readonly index: number;
  readonly wave: number;
  readonly branch: string;
  readonly dependsOn: readonly string[];
  readonly blocked: boolean;
  readonly outcome?: OrchestrationTaskOutcome;
  readonly status: RunStatus;
  readonly chips: readonly PhaseChipModel[];
}

/** One orchestration: a parent row with global phases and deliverable rows. */
export interface OrchestrationGroupModel {
  readonly orchestrationId: string;
  readonly displayId?: string;
  readonly name: string;
  readonly issueRef?: string;
  readonly issue?: Issue;
  readonly createdAt: string;
  readonly status: RunStatus;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly outcome?: OrchestrationOutcome;
  readonly history?: OrchestrationHistory;
  readonly globalChips: readonly PhaseChipModel[];
  readonly tasks: readonly TaskRowModel[];
  readonly runIds: readonly string[];
}

export interface GroupedRuns {
  readonly orchestrations: readonly OrchestrationGroupModel[];
  readonly standalone: readonly DashboardRun[];
}

/**
 * Aggregate precedence: a failure anywhere wins, then something still running,
 * then work that has not started, and only then a finished orchestration.
 */
const STATUS_RANK: Record<RunStatus, number> = {
  failed: 0,
  running: 1,
  aborted: 2,
  queued: 3,
  completed: 4,
};

const aggregate = (statuses: readonly RunStatus[]): RunStatus => {
  if (statuses.length === 0) return "queued";
  return statuses.reduce(
    (best, status) => (STATUS_RANK[status] < STATUS_RANK[best] ? status : best),
    "completed" as RunStatus,
  );
};

/** Blocked chips use the aborted colour when aggregated into a run status. */
const asRunStatus = (status: ChipStatus): RunStatus =>
  status === "blocked" ? "aborted" : status;

const isTerminal = (status: RunStatus): boolean =>
  status === "completed" || status === "failed" || status === "aborted";

const orderPhases = (phases: readonly PhaseKind[]): readonly PhaseKind[] => {
  const present = new Set(phases);
  return PHASE_ORDER.filter((phase) => present.has(phase));
};

const chipStatusOf = (run: DashboardRun | undefined): ChipStatus =>
  run?.status ?? "queued";

const chipFor = (
  phase: PhaseKind,
  run: DashboardRun | undefined,
  task: OrchestrationPlanTask | undefined,
): PhaseChipModel => ({
  phase,
  label: PHASE_LABEL[phase],
  status:
    run === undefined && task?.blocked === true ? "blocked" : chipStatusOf(run),
  ...(run === undefined ? {} : { runId: run.runId }),
  ...(run?.partial === true ? { partial: true } : {}),
  error: run?.error,
});

const doneAt = (runs: readonly DashboardRun[]): Date | undefined => {
  const times = runs
    .map((run) => run.finishedAt)
    .filter((value): value is string => value !== undefined)
    .map((value) => new Date(value).getTime());
  return times.length === 0 ? undefined : new Date(Math.max(...times));
};

const buildTaskRow = (
  task: OrchestrationPlanTask,
  taskPhases: readonly PhaseKind[],
  runs: readonly DashboardRun[],
): TaskRowModel => {
  const own = runs.filter((run) => run.meta?.taskKey === task.key);
  const declared = orderPhases(taskPhases);
  // Fixer and re-reviewer only appear once they have actually run.
  const extra = orderPhases(
    own
      .map((run) => run.meta?.phase)
      .filter((phase): phase is PhaseKind => phase !== undefined)
      .filter((phase) => !declared.includes(phase)),
  );
  const chips = [...declared, ...extra].map((phase) =>
    chipFor(
      phase,
      own.find((run) => run.meta?.phase === phase),
      task,
    ),
  );
  return {
    key: task.key,
    title: task.title,
    body: task.body,
    index: task.index,
    wave: task.wave,
    branch: task.branch,
    dependsOn: task.dependsOn,
    blocked: task.blocked === true || task.outcome?.status === "blocked",
    outcome: task.outcome,
    status:
      task.outcome === undefined
        ? aggregate(chips.map((chip) => asRunStatus(chip.status)))
        : asRunStatus(task.outcome.status),
    chips,
  };
};

const buildGroup = (
  plan: OrchestrationPlan,
  runs: readonly DashboardRun[],
): OrchestrationGroupModel => {
  const globalChips = orderPhases(plan.globalPhases).map((phase) =>
    chipFor(
      phase,
      runs.find(
        (run) => run.meta?.phase === phase && run.meta.taskKey === undefined,
      ),
      undefined,
    ),
  );
  const tasks = [...plan.tasks]
    .sort((left, right) =>
      left.wave === right.wave
        ? left.index - right.index
        : left.wave - right.wave,
    )
    .map((task) => buildTaskRow(task, plan.taskPhases, runs));
  const status =
    plan.outcome?.status ??
    aggregate([
      ...globalChips.map((chip) => asRunStatus(chip.status)),
      ...tasks.map((task) => task.status),
    ]);
  const startedAt = runs
    .map((run) => run.startedAt)
    .sort((left, right) => left.localeCompare(right))[0];
  return {
    orchestrationId: plan.orchestrationId,
    displayId:
      plan.displayId ??
      runs.find((run) => run.orchestrationDisplayId !== undefined)
        ?.orchestrationDisplayId,
    name: plan.name,
    issueRef: plan.issueRef,
    issue: plan.issue,
    createdAt: plan.createdAt,
    status,
    startedAt: startedAt ?? plan.createdAt,
    finishedAt:
      plan.outcome?.finishedAt ??
      (isTerminal(status) ? doneAt(runs)?.toISOString() : undefined),
    outcome: plan.outcome,
    globalChips,
    tasks,
    runIds: runs.map((run) => run.runId),
  };
};

/**
 * Rebuild a group for a run whose plan was never persisted (older state, or a
 * plan declared after the run): derive tasks and phases from run metadata.
 */
const buildSyntheticGroup = (
  orchestrationId: string,
  runs: readonly DashboardRun[],
): OrchestrationGroupModel => {
  const first = runs[0];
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
  const tasks: TaskRowModel[] = [...byTask.entries()].map(([key, taskRuns]) => {
    const meta = taskRuns[0]?.meta;
    const chips = orderPhases(
      taskRuns
        .map((run) => run.meta?.phase)
        .filter((phase): phase is PhaseKind => phase !== undefined),
    ).map((phase) =>
      chipFor(
        phase,
        taskRuns.find((run) => run.meta?.phase === phase),
        undefined,
      ),
    );
    return {
      key,
      title: meta?.taskTitle ?? key,
      body: "",
      index: meta?.taskIndex ?? 1,
      wave: meta?.wave ?? 1,
      branch: "",
      dependsOn: [],
      blocked: false,
      status: aggregate(chips.map((chip) => asRunStatus(chip.status))),
      chips,
    };
  });
  tasks.sort((left, right) =>
    left.wave === right.wave
      ? left.index - right.index
      : left.wave - right.wave,
  );
  const globalChips = orderPhases(
    globalRuns
      .map((run) => run.meta?.phase)
      .filter((phase): phase is PhaseKind => phase !== undefined),
  ).map((phase) =>
    chipFor(
      phase,
      globalRuns.find((run) => run.meta?.phase === phase),
      undefined,
    ),
  );
  const status = aggregate(
    [...globalChips, ...tasks.flatMap((task) => task.chips)].map((chip) =>
      asRunStatus(chip.status),
    ),
  );
  const startedAt = runs
    .map((run) => run.startedAt)
    .sort((left, right) => left.localeCompare(right))[0];
  return {
    orchestrationId,
    displayId: first?.orchestrationDisplayId,
    name: first?.meta?.orchestrationName ?? orchestrationId,
    createdAt: startedAt ?? new Date().toISOString(),
    status,
    startedAt: startedAt ?? new Date().toISOString(),
    ...(isTerminal(status) && doneAt(runs) !== undefined
      ? { finishedAt: doneAt(runs)!.toISOString() }
      : {}),
    globalChips,
    tasks,
    runIds: runs.map((run) => run.runId),
  };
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
  const runsByOrchestration = new Map<string, DashboardRun[]>();
  const standalone: DashboardRun[] = [];
  for (const run of runs) {
    const id = run.meta?.orchestrationId;
    if (id === undefined) {
      standalone.push(run);
      continue;
    }
    const existing = runsByOrchestration.get(id) ?? [];
    existing.push(run);
    runsByOrchestration.set(id, existing);
  }

  const seen = new Set<string>();
  const orchestrations: OrchestrationGroupModel[] = [];
  for (const plan of plans) {
    seen.add(plan.orchestrationId);
    orchestrations.push(
      buildGroup(plan, runsByOrchestration.get(plan.orchestrationId) ?? []),
    );
  }
  for (const [id, orchestrationRuns] of runsByOrchestration) {
    if (seen.has(id)) continue;
    orchestrations.push(buildSyntheticGroup(id, orchestrationRuns));
  }
  const historyById = new Map(
    history.map((entry) => [entry.orchestrationId, entry]),
  );
  return {
    orchestrations: orchestrations.map((group) => ({
      ...group,
      history: historyById.get(group.orchestrationId),
    })),
    standalone,
  };
};
