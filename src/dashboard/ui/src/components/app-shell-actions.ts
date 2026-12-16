import type { DataSource } from "../data-source.js";
import type {
  AppState,
  DashboardState,
  OrchestrationHistoryEdit,
} from "../types.js";
import { defaultSelection } from "./app-shell-selection.js";
import type { DefaultSelection } from "./app-shell-selection.js";

/** Apply one history edit when the workspace source is still current. */
export const applyHistoryEdit = async (input: {
  readonly source: DataSource;
  readonly state: AppState;
  readonly isCurrent: () => boolean;
  readonly id: string;
  readonly edit: OrchestrationHistoryEdit;
}): Promise<boolean> => {
  const entry = await input.source.editHistory(input.id, input.edit);
  if (!input.isCurrent()) {
    return false;
  }
  input.state.orchestrationHistory = [
    ...input.state.orchestrationHistory.filter(
      (item) => item.orchestrationId !== input.id,
    ),
    entry,
  ];
  return input.edit.action === "set-archived";
};

/** Merge a dashboard snapshot and choose a fallback selection when needed. */
export const applyDashboardState = (input: {
  readonly state: AppState;
  readonly next: DashboardState;
  readonly selectedOrchestrationId: string | null;
  readonly archivedView: boolean;
}): DefaultSelection | undefined => {
  const { state, next } = input;
  state.runs = next.runs;
  state.plans = next.plans ?? [];
  state.orchestrationHistory = next.orchestrationHistory ?? [];
  state.loading = false;
  state.error = null;
  state.stateError = next.stateError ?? null;
  return defaultSelection(
    state,
    input.selectedOrchestrationId,
    input.archivedView,
  );
};
