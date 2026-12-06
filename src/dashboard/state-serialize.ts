import type { JjChangeInfo } from "../JjWorkspaceManager.js";
import type { DashboardOwner } from "./orchestration-recovery.js";
import type { DashboardLaunch } from "./registry-types.js";
import { STATE_VERSION } from "./state-format.js";
import type { PersistedState } from "./state-format.js";
import type {
  DashboardEvent,
  DashboardRun,
  OrchestrationHistory,
  OrchestrationPlan,
} from "./types.js";

/** The subset of a registry that is persisted to disk. */
export interface PersistableRegistry {
  readonly cwd: string;
  readonly sessionId: string;
  stateGeneration: number;
  stateRevision: string | undefined;
  stateError: string | undefined;
  stateReadOnly: boolean;
  readonly runs: Map<string, DashboardRun>;
  readonly plans: Map<string, OrchestrationPlan>;
  readonly launches: Map<string, DashboardLaunch>;
  readonly orchestrationHistory: Map<string, OrchestrationHistory>;
  readonly history: DashboardEvent[];
  readonly graph: JjChangeInfo[];
  readonly activeOrchestrations: Map<string, DashboardOwner>;
}

export const serializeRun = (run: DashboardRun): Record<string, unknown> => ({
  runId: run.runId,
  label: run.label,
  workspaceName: run.workspaceName,
  vcs: run.vcs,
  issueRef: run.issueRef,
  issue: run.issue,
  reportPath: run.reportPath,
  partial: run.partial,
  checkpoint: run.checkpoint,
  error: run.error,
  meta: run.meta,
  status: run.status,
  iteration: run.iteration,
  startedAt: run.startedAt.toISOString(),
  finishedAt: run.finishedAt?.toISOString(),
  latestChanges: run.latestChanges,
  recordedDiff: run.recordedDiff,
  events: run.events,
});

export const persisted = (registry: PersistableRegistry): PersistedState => ({
  version: STATE_VERSION,
  generation: registry.stateGeneration,
  writer: registry.sessionId,
  runs: [...registry.runs.values()].map((run) => serializeRun(run)),
  plans: [...registry.plans.values()],
  launches: [...registry.launches.entries()],
  orchestrationHistory: [...registry.orchestrationHistory.values()],
  history: registry.history,
  graph: registry.graph,
  activeOrchestrations: [...registry.activeOrchestrations],
});
