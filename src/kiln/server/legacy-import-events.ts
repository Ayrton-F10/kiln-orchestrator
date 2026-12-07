/**
 * The store events a legacy dashboard state contributes, and the identity
 * checks that keep a retried import from appending them twice.
 */

import { DateTime, Option } from "effect";
import type { PersistedState } from "../../dashboard/state-format.js";
import type { DashboardEvent } from "../../dashboard/types.js";
import { isStateEvent } from "./store-events.js";
import type {
  StoreEvent,
  StoreStateEvent,
  WorkspaceStore,
} from "./store-types.js";

/**
 * The store events the legacy state contributes, in import order.
 *
 * Every durable `PersistedState` field migrates: runs, plans, orchestration
 * history (tags), launches, the dashboard event log (`history`), the work graph
 * (`graph`) and `activeOrchestrations`.
 *
 * `activeOrchestrations` maps an orchestration id to the process that last
 * owned it. It is not itself durable, but it is the evidence recovery needs: on
 * the next start, the owner is probed, and an orchestration whose owner is gone
 * is marked aborted. Dropping it here would leave an orchestration with no
 * outcome looking as if it were still running.
 */
export const legacyEvents = (state: PersistedState): readonly StoreEvent[] => {
  const events: StoreEvent[] = [];
  for (const run of state.runs) {
    events.push({ kind: "run", run });
  }
  for (const plan of state.plans) {
    events.push({ kind: "plan", plan });
  }
  for (const entry of state.orchestrationHistory) {
    events.push({ kind: "orchestration_history", entry });
  }
  for (const [id, launch] of state.launches) {
    events.push({ kind: "launch", id, launch });
  }
  for (const [id, owner] of state.activeOrchestrations) {
    events.push({ kind: "active_orchestration", id, owner });
  }
  // The graph is one value the store replaces, so import it only when present.
  if (state.graph.length > 0) {
    events.push({ kind: "graph", graph: state.graph });
  }
  // The dashboard event log is appended in its original order.
  for (const event of state.history) {
    events.push(event);
  }
  return events;
};

/** A canonical key for a dashboard event, with its timestamp as ISO text. */
const dashboardEventKey = (event: DashboardEvent): string => {
  const parsed = DateTime.make(event.timestamp);
  const timestamp = Option.isSome(parsed)
    ? DateTime.toDate(parsed.value).toISOString()
    : event.timestamp;
  return JSON.stringify({ ...event, timestamp });
};

/** Whether two work graphs hold the same changes in the same order. */
const sameGraph = (
  left: readonly unknown[],
  right: readonly unknown[],
): boolean => JSON.stringify(left) === JSON.stringify(right);

/**
 * Whether the store already holds this state change.
 *
 * Each state change has a stable identity and the fold keys on it: a run by
 * `runId`, a plan and a history entry by `orchestrationId`, a launch by its id,
 * and the graph by its whole value, which it replaces. Comparing on that
 * identity, rather than on the whole record, matches how the store folds the
 * event, so an import that fails partway can be retried without re-appending
 * the events that landed.
 */
const stateEventInStore = (
  store: WorkspaceStore,
  event: StoreStateEvent,
): boolean => {
  switch (event.kind) {
    case "run": {
      const key = String(event.run["runId"]);
      return store.state.runs.some((run) => String(run["runId"]) === key);
    }
    case "plan": {
      return store.state.plans.some(
        (plan) => plan.orchestrationId === event.plan.orchestrationId,
      );
    }
    case "orchestration_history": {
      return store.state.orchestrationHistory.some(
        (entry) => entry.orchestrationId === event.entry.orchestrationId,
      );
    }
    case "launch": {
      return store.state.launches.some(([id]) => id === event.id);
    }
    case "graph": {
      return sameGraph(store.state.graph, event.graph);
    }
    case "active_orchestration": {
      return store.state.activeOrchestrations.some(
        ([id]) => id === event.id,
      );
    }
  }
};

/**
 * Whether the store already holds this event. State changes use their stable
 * identity; a dashboard event has none the fold keys on, so an equal event
 * already in the log is treated as the same one.
 */
const alreadyInStore = (store: WorkspaceStore, event: StoreEvent): boolean =>
  isStateEvent(event)
    ? stateEventInStore(store, event)
    : store.state.history.some(
        (existing) => dashboardEventKey(existing) === dashboardEventKey(event),
      );

/** The events the store is missing, so a retried import adds no duplicates. */
export const pendingEvents = (
  store: WorkspaceStore,
  events: readonly StoreEvent[],
): readonly StoreEvent[] =>
  events.filter((event) => !alreadyInStore(store, event));
