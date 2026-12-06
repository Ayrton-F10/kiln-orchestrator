import type { JjChangeInfo } from "../JjWorkspaceManager.js";
import type { DashboardOwner } from "./orchestration-recovery.js";
import { dashboardOwnerSchema } from "./orchestration-recovery.js";
import type { DashboardLaunch } from "./registry-types.js";
import type { PersistedState } from "./state-format.js";
import type {
  DashboardEvent,
  DashboardRun,
  OrchestrationHistory,
  OrchestrationPlan,
} from "./types.js";

/** A validated state file, decoded into the dashboard's in-memory types. */
export interface LoadedState {
  readonly runs: DashboardRun[];
  readonly plans: OrchestrationPlan[];
  readonly launches?: [string, DashboardLaunch][];
  readonly orchestrationHistory: OrchestrationHistory[];
  readonly history: DashboardEvent[];
  readonly graph: JjChangeInfo[];
  readonly activeOrchestrations: Map<string, DashboardOwner>;
  readonly generation: number;
  readonly writer: string;
  readonly stateError: string | undefined;
  readonly stateReadOnly: boolean;
  readonly stateRevision: string | undefined;
}

export const emptyLoadedState = (): LoadedState => ({
  runs: [],
  plans: [],
  launches: [],
  orchestrationHistory: [],
  history: [],
  graph: [],
  activeOrchestrations: new Map(),
  generation: 0,
  writer: "",
  stateError: undefined,
  stateReadOnly: false,
  stateRevision: undefined,
});

export const loadActiveOrchestrations = (
  raw: [string, unknown][] | undefined,
): Map<string, DashboardOwner> => {
  const activeOrchestrations = new Map<string, DashboardOwner>();
  for (const [id, value] of raw ?? []) {
    const owner = dashboardOwnerSchema.safeParse(value);
    if (owner.success) {
      activeOrchestrations.set(id, owner.data);
    }
  }
  return activeOrchestrations;
};

export const toLoadedState = (
  state: PersistedState,
  revision: string | undefined,
  decodeRuns: (runs: Record<string, unknown>[]) => DashboardRun[],
): LoadedState => ({
  runs: decodeRuns(state.runs),
  plans: state.plans,
  launches: state.launches,
  orchestrationHistory: state.orchestrationHistory,
  history: state.history,
  graph: state.graph,
  activeOrchestrations: loadActiveOrchestrations(state.activeOrchestrations),
  generation: state.generation,
  writer: state.writer,
  stateError: undefined,
  stateReadOnly: false,
  stateRevision: revision,
});
