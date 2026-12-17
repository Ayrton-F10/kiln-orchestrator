import { DateTime, Option } from "effect";
import type { JjChangeInfo } from "../jj/service.js";
import type { DashboardLaunch } from "../../dashboard/registry-types.js";
import type {
  DashboardEvent,
  OrchestrationHistory,
  OrchestrationPlan,
} from "../../dashboard/types.js";
import { StoreError } from "./errors.js";
import { isRecord } from "./store-types.js";
import type {
  StoredRun,
  StoreEvent,
  StoreState,
  StoreStateEvent,
} from "./store-types.js";

const fail = (message: string): never => {
  throw new StoreError({ message, operation: "decode" });
};

/** Whether an event is a state change rather than a `DashboardEvent`. */
export const isStateEvent = (event: StoreEvent): event is StoreStateEvent =>
  "kind" in event;

export const isDashboardEvent = (value: unknown): value is DashboardEvent => {
  if (!isRecord(value)) {
    return false;
  }
  const { timestamp } = value;
  return (
    typeof value["type"] === "string" &&
    typeof value["runId"] === "string" &&
    (timestamp instanceof Date ||
      typeof timestamp === "string" ||
      typeof timestamp === "number")
  );
};

/** Revive a JSON timestamp into the `Date` the dashboard's event type uses. */
export const rehydrateDashboardEvent = (
  event: DashboardEvent,
): DashboardEvent => {
  const parsed = DateTime.make(event.timestamp);
  if (Option.isNone(parsed)) {
    return fail("The event timestamp is invalid.");
  }
  return { ...event, timestamp: DateTime.toDate(parsed.value) };
};

export const isPlan = (value: unknown): value is OrchestrationPlan =>
  isRecord(value) &&
  typeof value["orchestrationId"] === "string" &&
  typeof value["name"] === "string" &&
  Array.isArray(value["tasks"]);

export const isOrchestrationHistory = (
  value: unknown,
): value is OrchestrationHistory =>
  isRecord(value) &&
  typeof value["orchestrationId"] === "string" &&
  Array.isArray(value["tags"]) &&
  typeof value["archived"] === "boolean";

export const isLaunch = (value: unknown): value is DashboardLaunch =>
  isRecord(value) && typeof value["taskFile"] === "string";

export const isGraph = (value: unknown): value is JjChangeInfo =>
  isRecord(value) && typeof value["changeId"] === "string";

const isGraphArray = (value: unknown): value is JjChangeInfo[] =>
  Array.isArray(value) && value.every((entry) => isGraph(entry));

const requireRecord = (
  value: unknown,
  field: string,
): Record<string, unknown> =>
  isRecord(value) ? value : fail(`The ${field} is not a JSON object.`);

const requirePlan = (value: unknown): StoreStateEvent =>
  isPlan(value)
    ? { kind: "plan", plan: value }
    : fail("The plan is malformed.");

const requireHistory = (value: unknown): StoreStateEvent =>
  isOrchestrationHistory(value)
    ? { kind: "orchestration_history", entry: value }
    : fail("The orchestration history is malformed.");

const requireLaunch = (raw: Record<string, unknown>): StoreStateEvent => {
  const { id, launch } = raw;
  if (typeof id !== "string" || !isLaunch(launch)) {
    return fail("The launch is malformed.");
  }
  return { kind: "launch", id, launch };
};

const requireGraph = (raw: Record<string, unknown>): StoreStateEvent => {
  const { graph } = raw;
  return isGraphArray(graph)
    ? { kind: "graph", graph }
    : fail("The graph is malformed.");
};

const requireActiveOrchestration = (
  raw: Record<string, unknown>,
): StoreStateEvent => {
  const { id, owner } = raw;
  return typeof id === "string" && id !== ""
    ? { kind: "active_orchestration", id, owner }
    : fail("The active orchestration is malformed.");
};

const decodeStateEvent = (raw: Record<string, unknown>): StoreStateEvent => {
  switch (raw["kind"]) {
    case "run": {
      return { kind: "run", run: requireRecord(raw["run"], "run") };
    }
    case "plan": {
      return requirePlan(raw["plan"]);
    }
    case "orchestration_history": {
      return requireHistory(raw["entry"]);
    }
    case "launch": {
      return requireLaunch(raw);
    }
    case "graph": {
      return requireGraph(raw);
    }
    case "active_orchestration": {
      return requireActiveOrchestration(raw);
    }
    default: {
      return fail("The event has an unknown kind.");
    }
  }
};

/** Encode one event as a single JSON line. */
export const encodeEvent = (event: StoreEvent): string => JSON.stringify(event);

/** Decode one event value: a `DashboardEvent` or a state change. */
export const decodeEvent = (raw: unknown): StoreEvent => {
  if (!isRecord(raw)) {
    return fail("The event is not a JSON object.");
  }
  if ("kind" in raw) {
    return decodeStateEvent(raw);
  }
  if (isDashboardEvent(raw)) {
    return rehydrateDashboardEvent(raw);
  }
  return fail("The event is malformed.");
};

/** Parse one JSONL line into a store event. */
export const parseEventLine = (line: string): StoreEvent =>
  decodeEvent(JSON.parse(line));

const upsert = <T>(
  items: readonly T[],
  next: T,
  key: (item: T) => string,
): T[] => {
  const wanted = key(next);
  const index = items.findIndex((item) => key(item) === wanted);
  if (index === -1) {
    return [...items, next];
  }
  const copy = [...items];
  copy[index] = next;
  return copy;
};

const runKey = (run: StoredRun): string => String(run["runId"]);

const applyStateEvent = (
  state: StoreState,
  event: StoreStateEvent,
): StoreState => {
  switch (event.kind) {
    case "run": {
      return { ...state, runs: upsert(state.runs, event.run, runKey) };
    }
    case "plan": {
      return {
        ...state,
        plans: upsert(state.plans, event.plan, (plan) => plan.orchestrationId),
      };
    }
    case "orchestration_history": {
      return {
        ...state,
        orchestrationHistory: upsert(
          state.orchestrationHistory,
          event.entry,
          (entry) => entry.orchestrationId,
        ),
      };
    }
    case "launch": {
      return {
        ...state,
        launches: upsert(
          state.launches,
          [event.id, event.launch],
          (launch) => launch[0],
        ),
      };
    }
    case "active_orchestration": {
      return {
        ...state,
        activeOrchestrations: upsert(
          state.activeOrchestrations,
          [event.id, event.owner],
          (entry) => entry[0],
        ),
      };
    }
    case "graph": {
      return { ...state, graph: [...event.graph] };
    }
  }
};

/** Fold one event into the state. */
export const applyEvent = (state: StoreState, event: StoreEvent): StoreState =>
  isStateEvent(event)
    ? applyStateEvent(state, event)
    : { ...state, history: [...state.history, event] };
