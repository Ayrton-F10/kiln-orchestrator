import type {
  DashboardRun,
  Issue,
  OrchestrationHistory,
  OrchestrationOutcome,
  OrchestrationPlan,
  OrchestrationPlanTask,
  OrchestrationTaskOutcome,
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
  /** Where this deliverable's own wave's integration stands. */
  readonly integration: PhaseChipModel;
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

export const aggregate = (statuses: readonly RunStatus[]): RunStatus => {
  if (statuses.length === 0) {
    return "queued";
  }
  return statuses.reduce<RunStatus>(
    (best, status) => (STATUS_RANK[status] < STATUS_RANK[best] ? status : best),
    "completed",
  );
};

/** Blocked chips use the aborted colour when aggregated into a run status. */
export const asRunStatus = (status: ChipStatus): RunStatus =>
  status === "blocked" ? "aborted" : status;

const isTerminal = (status: RunStatus): boolean =>
  status === "completed" || status === "failed" || status === "aborted";

export const orderPhases = (
  phases: readonly PhaseKind[],
): readonly PhaseKind[] => {
  const present = new Set(phases);
  return PHASE_ORDER.filter((phase) => present.has(phase));
};

export const phasesOf = (runs: readonly DashboardRun[]): PhaseKind[] =>
  runs
    .map((run) => run.meta?.phase)
    .filter((phase): phase is PhaseKind => phase !== undefined);

const chipFor = (
  phase: PhaseKind,
  run: DashboardRun | undefined,
  task: OrchestrationPlanTask | undefined,
): PhaseChipModel => ({
  phase,
  label: PHASE_LABEL[phase],
  status:
    run === undefined && task?.blocked === true
      ? "blocked"
      : (run?.status ?? "queued"),
  ...(run === undefined ? {} : { runId: run.runId }),
  ...(run?.partial === true ? { partial: true } : {}),
  error: run?.error,
});

/** The last run that ran a phase, so a retried phase shows its latest try. */
const lastRunForPhase = (
  phase: PhaseKind,
  runs: readonly DashboardRun[],
): DashboardRun | undefined => {
  for (let index = runs.length - 1; index >= 0; index -= 1) {
    const run = runs[index];
    if (run?.meta?.phase === phase) {
      return run;
    }
  }
  return undefined;
};

export const chipsFor = (
  phases: readonly PhaseKind[],
  runs: readonly DashboardRun[],
  task: OrchestrationPlanTask | undefined,
): PhaseChipModel[] =>
  orderPhases(phases).map((phase) =>
    chipFor(phase, lastRunForPhase(phase, runs), task),
  );

/**
 * The merger that integrated a wave. Each wave has its own, so a deliverable
 * is matched to the wave it belongs to. Older state has one merger for the
 * whole orchestration, which is still the right row for every deliverable.
 */
const integrationRun = (
  wave: number,
  runs: readonly DashboardRun[],
): DashboardRun | undefined => {
  const mergers = runs.filter((run) => run.meta?.phase === "merger");
  const waveTagged = mergers.some((run) => run.meta?.wave !== undefined);
  if (!waveTagged) {
    return mergers.at(-1);
  }
  for (let index = mergers.length - 1; index >= 0; index -= 1) {
    const run = mergers[index];
    if (run?.meta?.wave === wave) {
      return run;
    }
  }
  return undefined;
};

const doneAt = (runs: readonly DashboardRun[]): Date | undefined => {
  const times = runs
    .map((run) => run.finishedAt)
    .filter((value): value is string => value !== undefined)
    .map((value) => new Date(value).getTime());
  return times.length === 0 ? undefined : new Date(Math.max(...times));
};

export const earliestStart = (
  runs: readonly DashboardRun[],
): string | undefined => {
  const starts = runs.map((run) => run.startedAt);
  starts.sort((left, right) => left.localeCompare(right));
  return starts[0];
};

export const byWaveThenIndex = (
  left: { readonly wave: number; readonly index: number },
  right: { readonly wave: number; readonly index: number },
): number =>
  left.wave === right.wave ? left.index - right.index : left.wave - right.wave;

const buildTaskRow = (
  task: OrchestrationPlanTask,
  taskPhases: readonly PhaseKind[],
  runs: readonly DashboardRun[],
): TaskRowModel => {
  const own = runs.filter((run) => run.meta?.taskKey === task.key);
  const declared = orderPhases(taskPhases);
  // Fixer and re-reviewer only appear once they have actually run.
  const extra = orderPhases(
    phasesOf(own).filter((phase) => !declared.includes(phase)),
  );
  const chips = chipsFor([...declared, ...extra], own, task);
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
    integration: chipFor("merger", integrationRun(task.wave, runs), undefined),
  };
};

export const buildGroup = (
  plan: OrchestrationPlan,
  runs: readonly DashboardRun[],
): OrchestrationGroupModel => {
  const globalRuns = runs.filter((run) => run.meta?.taskKey === undefined);
  const globalChips = chipsFor(plan.globalPhases, globalRuns, undefined);
  const ordered = [...plan.tasks];
  ordered.sort(byWaveThenIndex);
  const tasks = ordered.map((task) =>
    buildTaskRow(task, plan.taskPhases, runs),
  );
  const status =
    plan.outcome?.status ??
    aggregate([
      ...globalChips.map((chip) => asRunStatus(chip.status)),
      ...tasks.map((task) => task.status),
    ]);
  const startedAt = earliestStart(runs);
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
