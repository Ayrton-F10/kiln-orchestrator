/**
 * The on-disk dashboard state, and the strict reader for it.
 *
 * The state file is shared by more than one writer in the current design, so
 * reading it is a boundary: a malformed entry must be reported and preserved,
 * never silently dropped. The reader validates the parts the dashboard needs
 * to render, and leaves the deeply nested payloads alone.
 */

import type { JjChangeInfo } from "../JjWorkspaceManager.js";
import type { DashboardLaunch } from "./registry-types.js";
import type {
  DashboardEvent,
  OrchestrationHistory,
  OrchestrationPlan,
} from "./types.js";

/** Bumped when the persisted shape changes in a way readers must know about. */
export const STATE_VERSION = 1;

/** One workspace's persisted dashboard state. */
export interface PersistedState {
  readonly version: number;
  readonly generation: number;
  readonly writer: string;
  readonly runs: Record<string, unknown>[];
  readonly plans: OrchestrationPlan[];
  readonly launches: [string, DashboardLaunch][];
  readonly orchestrationHistory: OrchestrationHistory[];
  readonly history: DashboardEvent[];
  readonly graph: JjChangeInfo[];
  readonly activeOrchestrations: [string, unknown][];
}

export const emptyPersistedState = (): PersistedState => ({
  version: STATE_VERSION,
  generation: 0,
  writer: "",
  runs: [],
  plans: [],
  launches: [],
  orchestrationHistory: [],
  history: [],
  graph: [],
  activeOrchestrations: [],
});

/** A state file that cannot be read without guessing. */
const fail = (message: string): never => {
  throw new Error(message);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isArrayOf = <T>(
  value: unknown,
  predicate: (entry: unknown) => entry is T,
): value is T[] => Array.isArray(value) && value.every((entry) => predicate(entry));

const isString = (value: unknown): value is string =>
  typeof value === "string";

const isTimestamp = (value: unknown): boolean =>
  typeof value === "string" ||
  typeof value === "number" ||
  value instanceof Date;

const isRunRecord = (value: unknown): value is Record<string, unknown> =>
  isRecord(value) &&
  isString(value["runId"]) &&
  value["runId"] !== "" &&
  isString(value["label"]) &&
  isTimestamp(value["startedAt"]);

const isPlanTask = (value: unknown): boolean =>
  isRecord(value) && isString(value["key"]);

const isPlan = (value: unknown): value is OrchestrationPlan =>
  isRecord(value) &&
  isString(value["orchestrationId"]) &&
  value["orchestrationId"] !== "" &&
  isString(value["name"]) &&
  isTimestamp(value["createdAt"]) &&
  Array.isArray(value["tasks"]) &&
  value["tasks"].every((entry) => isPlanTask(entry));

const isHistory = (value: unknown): value is OrchestrationHistory =>
  isRecord(value) &&
  isString(value["orchestrationId"]) &&
  isArrayOf(value["tags"], isString) &&
  typeof value["archived"] === "boolean";

const isLaunch = (value: unknown): value is DashboardLaunch =>
  isRecord(value) && isString(value["taskFile"]);

const isLaunchTuple = (
  value: unknown,
): value is [string, DashboardLaunch] =>
  Array.isArray(value) &&
  value.length === 2 &&
  isString(value[0]) &&
  isLaunch(value[1]);

const isOwnerTuple = (value: unknown): value is [string, unknown] =>
  Array.isArray(value) &&
  value.length === 2 &&
  isString(value[0]) &&
  isRecord(value[1]);

const isEventRecord = (value: unknown): value is DashboardEvent =>
  isRecord(value) &&
  isString(value["type"]) &&
  isString(value["runId"]) &&
  isTimestamp(value["timestamp"]);

const isGraphRecord = (value: unknown): value is JjChangeInfo =>
  isRecord(value) && isString(value["changeId"]);

const optionalNumber = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const optionalArray = <T>(
  value: unknown,
  label: string,
  predicate: (entry: unknown) => entry is T,
): T[] => {
  if (value === undefined) {
    return [];
  }
  if (!isArrayOf(value, predicate)) {
    return fail(`${label} contains an entry the dashboard cannot read`);
  }
  return value;
};

/**
 * Parse and validate a persisted state. A missing top-level array is treated
 * as empty for older files; a malformed entry is an error so the caller can
 * quarantine the file instead of overwriting it.
 */
export const parsePersistedState = (raw: unknown): PersistedState => {
  if (!isRecord(raw)) {
    return fail("the state is not a JSON object");
  }
  return {
    version: optionalNumber(raw["version"], STATE_VERSION),
    generation: optionalNumber(raw["generation"], 0),
    writer: isString(raw["writer"]) ? raw["writer"] : "",
    runs: optionalArray(raw["runs"], "runs", isRunRecord),
    plans: optionalArray(raw["plans"], "plans", isPlan),
    launches: optionalArray(raw["launches"], "launches", isLaunchTuple),
    orchestrationHistory: optionalArray(
      raw["orchestrationHistory"],
      "orchestrationHistory",
      isHistory,
    ),
    history: optionalArray(raw["history"], "history", isEventRecord),
    graph: optionalArray(raw["graph"], "graph", isGraphRecord),
    activeOrchestrations: optionalArray(
      raw["activeOrchestrations"],
      "activeOrchestrations",
      isOwnerTuple,
    ),
  };
};

/** The error text shown when a state cannot be read. */
export const describeStateError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The Node error code, when the value carries one. */
export const errorCode = (error: unknown): string | undefined =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  typeof error.code === "string"
    ? error.code
    : undefined;
