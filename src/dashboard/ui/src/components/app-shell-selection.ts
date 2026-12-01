import type { AppState, DashboardRun, OrchestrationHistory } from "../types.js";

export interface DefaultSelection {
  readonly orchestrationId: string | null;
  readonly runId: string | null;
}

const overviewExists = (
  state: AppState,
  orchestrationId: string | null,
): boolean =>
  orchestrationId !== null &&
  (state.plans.some((plan) => plan.orchestrationId === orchestrationId) ||
    state.runs.some((run) => run.meta?.orchestrationId === orchestrationId));

const archivedIds = (
  history: readonly OrchestrationHistory[],
): ReadonlySet<string> =>
  new Set(
    history
      .filter((entry) => entry.archived)
      .map((entry) => entry.orchestrationId),
  );

const latestRun = (
  runs: readonly DashboardRun[],
  archived: ReadonlySet<string>,
  archiveView: boolean,
): DashboardRun | null =>
  runs.reduce<DashboardRun | null>((current, run) => {
    if (archived.has(run.meta?.orchestrationId ?? "") !== archiveView) {
      return current;
    }
    if (current !== null && run.startedAt <= current.startedAt) {
      return current;
    }
    return run;
  }, null);

const latestPlanId = (
  plans: AppState["plans"],
  archived: ReadonlySet<string>,
  archiveView: boolean,
): string | null => {
  for (let index = plans.length - 1; index >= 0; index -= 1) {
    const plan = plans[index];
    if (
      plan !== undefined &&
      archived.has(plan.orchestrationId) === archiveView
    ) {
      return plan.orchestrationId;
    }
  }
  return null;
};

/** The selection to fall back to when the current one no longer exists. */
export const defaultSelection = (
  state: AppState,
  selectedOrchestrationId: string | null,
  archiveView: boolean,
): DefaultSelection | undefined => {
  if (
    overviewExists(state, selectedOrchestrationId) ||
    state.runs.some((run) => run.runId === state.selectedRunId)
  ) {
    return undefined;
  }
  const archived = archivedIds(state.orchestrationHistory);
  const latest = latestRun(state.runs, archived, archiveView);
  const orchestrationId =
    latest?.meta?.orchestrationId ??
    (latest === null ? latestPlanId(state.plans, archived, archiveView) : null);
  return {
    orchestrationId,
    runId: orchestrationId === null ? (latest?.runId ?? null) : null,
  };
};
