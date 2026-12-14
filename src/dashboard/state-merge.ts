/**
 * Merge two views of the same workspace state.
 *
 * Two dashboards may be alive at once. Each loads the file, tracks its own
 * runs, and saves a snapshot. When the on-disk generation is no longer the one
 * a writer loaded, the writer merges rather than overwriting: runs and plans
 * are joined by id, taking the more advanced copy, and the event history is
 * deduplicated by its identity.
 */

import type { JjChangeInfo } from "../kiln/sandcastle.js";
import type { DashboardLaunch } from "./registry-types.js";
import type { PersistedState } from "./state-format.js";
import type {
  DashboardEvent,
  OrchestrationHistory,
  OrchestrationPlan,
} from "./types.js";

const HISTORY_LIMIT = 5000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const timestampMs = (value: unknown): number => {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
};

const text = (value: unknown): string =>
  typeof value === "string" ? value : "";

const statusRank = (value: unknown): number => {
  if (value === "completed") {
    return 4;
  }
  if (value === "failed") {
    return 3;
  }
  if (value === "aborted") {
    return 2;
  }
  return value === "running" ? 1 : 0;
};

interface RunScore {
  readonly status: number;
  readonly events: number;
  readonly finished: number;
  readonly started: number;
}

const runScore = (run: Record<string, unknown>): RunScore => ({
  status: statusRank(run["status"]),
  events: Array.isArray(run["events"]) ? run["events"].length : 0,
  finished: timestampMs(run["finishedAt"]),
  started: timestampMs(run["startedAt"]),
});

const isMoreAdvanced = (left: RunScore, right: RunScore): boolean => {
  if (right.status !== left.status) {
    return right.status > left.status;
  }
  if (right.events !== left.events) {
    return right.events > left.events;
  }
  if (right.finished !== left.finished) {
    return right.finished > left.finished;
  }
  return right.started >= left.started;
};

const pickRun = (
  left: Record<string, unknown>,
  right: Record<string, unknown>,
): Record<string, unknown> =>
  isMoreAdvanced(runScore(left), runScore(right)) ? right : left;

const runIdOf = (run: Record<string, unknown>): string => text(run["runId"]);

const mergeRuns = (
  left: readonly Record<string, unknown>[],
  right: readonly Record<string, unknown>[],
): Record<string, unknown>[] => {
  const runs = new Map<string, Record<string, unknown>>();
  for (const run of left) {
    const id = runIdOf(run);
    if (id !== "") {
      runs.set(id, run);
    }
  }
  for (const run of right) {
    const id = runIdOf(run);
    if (id === "") {
      continue;
    }
    const previous = runs.get(id);
    runs.set(id, previous === undefined ? run : pickRun(previous, run));
  }
  return [...runs.values()];
};

interface PlanScore {
  readonly outcome: number;
  readonly taskOutcomes: number;
  readonly integrated: number;
  readonly created: number;
}

const planScore = (plan: OrchestrationPlan): PlanScore => ({
  outcome: plan.outcome === undefined ? 0 : 1,
  taskOutcomes: plan.tasks.filter((task) => task.outcome !== undefined).length,
  integrated: plan.integratedTasks?.length ?? 0,
  created: timestampMs(plan.createdAt),
});

const isPlanMoreAdvanced = (left: PlanScore, right: PlanScore): boolean => {
  if (right.outcome !== left.outcome) {
    return right.outcome > left.outcome;
  }
  if (right.taskOutcomes !== left.taskOutcomes) {
    return right.taskOutcomes > left.taskOutcomes;
  }
  if (right.integrated !== left.integrated) {
    return right.integrated > left.integrated;
  }
  return right.created >= left.created;
};

const mergePlans = (
  left: readonly OrchestrationPlan[],
  right: readonly OrchestrationPlan[],
): OrchestrationPlan[] => {
  const plans = new Map<string, OrchestrationPlan>();
  for (const plan of left) {
    plans.set(plan.orchestrationId, plan);
  }
  for (const plan of right) {
    const previous = plans.get(plan.orchestrationId);
    if (previous === undefined) {
      plans.set(plan.orchestrationId, plan);
      continue;
    }
    plans.set(
      plan.orchestrationId,
      isPlanMoreAdvanced(planScore(previous), planScore(plan))
        ? plan
        : previous,
    );
  }
  return [...plans.values()];
};

const mergeLaunches = (
  left: readonly [string, DashboardLaunch][],
  right: readonly [string, DashboardLaunch][],
): [string, DashboardLaunch][] => [...new Map([...left, ...right]).entries()];

const mergeHistoryMeta = (
  left: readonly OrchestrationHistory[],
  right: readonly OrchestrationHistory[],
): OrchestrationHistory[] => {
  const entries = new Map(left.map((entry) => [entry.orchestrationId, entry]));
  for (const entry of right) {
    const previous = entries.get(entry.orchestrationId);
    if (previous === undefined) {
      entries.set(entry.orchestrationId, entry);
      continue;
    }
    const tags = [...previous.tags];
    for (const tag of entry.tags) {
      if (
        !tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())
      ) {
        tags.push(tag);
      }
    }
    entries.set(entry.orchestrationId, { ...entry, tags });
  }
  return [...entries.values()];
};

const eventIdentity = (event: DashboardEvent): string => {
  const base = `${event.type}|${event.runId}|${String(
    timestampMs(event.timestamp),
  )}`;
  if (event.type !== "agent") {
    return base;
  }
  const payload: unknown = event.event;
  if (!isRecord(payload)) {
    return base;
  }
  const part = isRecord(payload["part"]) ? payload["part"] : {};
  return `${base}|${text(payload["type"])}|${text(part["id"])}`;
};

const mergeHistory = (
  left: readonly DashboardEvent[],
  right: readonly DashboardEvent[],
): DashboardEvent[] => {
  const events = new Map<string, DashboardEvent>();
  for (const event of left) {
    events.set(eventIdentity(event), event);
  }
  for (const event of right) {
    events.set(eventIdentity(event), event);
  }
  return [...events.values()]
    .toSorted((a, b) => timestampMs(a.timestamp) - timestampMs(b.timestamp))
    .slice(-HISTORY_LIMIT);
};

const graphIdentity = (entry: JjChangeInfo): string =>
  text(entry.changeId) || text(entry.commitId) || JSON.stringify(entry);

const mergeGraph = (
  left: readonly JjChangeInfo[],
  right: readonly JjChangeInfo[],
): JjChangeInfo[] => {
  const entries = new Map<string, JjChangeInfo>();
  for (const entry of left) {
    entries.set(graphIdentity(entry), entry);
  }
  for (const entry of right) {
    entries.set(graphIdentity(entry), entry);
  }
  return [...entries.values()];
};

const mergeOwners = (
  left: readonly [string, unknown][],
  right: readonly [string, unknown][],
): [string, unknown][] => [...new Map([...left, ...right]).entries()];

/** Join the on-disk state with the writer's state without dropping either. */
export const mergePersistedState = (
  onDisk: PersistedState,
  incoming: PersistedState,
): PersistedState => ({
  version: Math.max(onDisk.version, incoming.version),
  generation: Math.max(onDisk.generation, incoming.generation),
  writer: incoming.writer,
  runs: mergeRuns(onDisk.runs, incoming.runs),
  plans: mergePlans(onDisk.plans, incoming.plans),
  launches: mergeLaunches(onDisk.launches, incoming.launches),
  orchestrationHistory: mergeHistoryMeta(
    onDisk.orchestrationHistory,
    incoming.orchestrationHistory,
  ),
  history: mergeHistory(onDisk.history, incoming.history),
  graph: mergeGraph(onDisk.graph, incoming.graph),
  activeOrchestrations: mergeOwners(
    onDisk.activeOrchestrations,
    incoming.activeOrchestrations,
  ),
});
