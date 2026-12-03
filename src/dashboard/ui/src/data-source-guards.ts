import { isOptionalString, isRecord, stringField } from "./dom.js";
import type {
  DashboardState,
  IssuesResult,
  ListedIssue,
  ProjectConfig,
  WorkGraph,
  WorkGraphNode,
  WorkGraphResult,
} from "./types.js";

export const isDashboardState = (value: unknown): value is DashboardState =>
  isRecord(value) && Array.isArray(value.runs);

/** Project settings the dashboard can show. */
const CONFIG_KEYS = [
  "projectCode",
  "agent",
  "model",
  "sandboxProvider",
  "reviewAgent",
] as const;

export const isProjectConfig = (value: unknown): value is ProjectConfig =>
  isRecord(value) && CONFIG_KEYS.every((key) => isOptionalString(value[key]));

/** Narrow a payload to a listed issue, for the API and component seams. */
export const isListedIssue = (value: unknown): value is ListedIssue =>
  isRecord(value) &&
  stringField(value, "ref") !== undefined &&
  stringField(value, "title") !== undefined &&
  stringField(value, "url") !== undefined &&
  (value.state === "open" || value.state === "closed") &&
  isOptionalString(value.body) &&
  isOptionalString(value.updatedAt) &&
  Array.isArray(value.labels) &&
  value.labels.every((label: unknown) => typeof label === "string");

export const isIssuesResult = (value: unknown): value is IssuesResult =>
  isRecord(value) &&
  (value.tracker === null || typeof value.tracker === "string") &&
  Array.isArray(value.issues) &&
  value.issues.every((issue: unknown) => isListedIssue(issue)) &&
  isOptionalString(value.error);

const isStringArray = (value: unknown): value is readonly string[] =>
  Array.isArray(value) &&
  value.every((entry: unknown) => typeof entry === "string");

const isWorkGraphNode = (value: unknown): value is WorkGraphNode =>
  isRecord(value) &&
  stringField(value, "id") !== undefined &&
  stringField(value, "title") !== undefined &&
  (value.contentSource === "tracker" || value.contentSource === "local") &&
  isOptionalString(value.issueRef) &&
  isOptionalString(value.parentId) &&
  isOptionalString(value.body) &&
  isOptionalString(value.branch) &&
  isStringArray(value.acceptance) &&
  isStringArray(value.dependsOn);

const isWorkGraph = (value: unknown): value is WorkGraph =>
  isRecord(value) &&
  value.version === 1 &&
  typeof value.revision === "number" &&
  Array.isArray(value.nodes) &&
  value.nodes.every((node: unknown) => isWorkGraphNode(node));

export const isWorkGraphResult = (value: unknown): value is WorkGraphResult =>
  isRecord(value) && isWorkGraph(value.graph) && isOptionalString(value.error);
