import { isOptionalString, isRecord, stringField } from "./dom.js";
import type {
  DashboardState,
  IssuesResult,
  JobAttempt,
  JobIncident,
  JobView,
  ListedIssue,
  ProjectConfig,
  PublishNodeResult,
  PublishNodeStatus,
  PublishWorkGraphResult,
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
  (value.canPublish === undefined || typeof value.canPublish === "boolean") &&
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

const isPublishStatus = (value: unknown): value is PublishNodeStatus =>
  value === "published" ||
  value === "already-linked" ||
  value === "skipped" ||
  value === "failed";

const isPublishNodeResult = (value: unknown): value is PublishNodeResult =>
  isRecord(value) &&
  stringField(value, "id") !== undefined &&
  stringField(value, "title") !== undefined &&
  isPublishStatus(value.status) &&
  isOptionalString(value.issueRef) &&
  isOptionalString(value.url) &&
  isOptionalString(value.error);

export const isPublishWorkGraphResult = (
  value: unknown,
): value is PublishWorkGraphResult =>
  isRecord(value) &&
  isWorkGraph(value.graph) &&
  Array.isArray(value.results) &&
  value.results.every((entry: unknown) => isPublishNodeResult(entry));

const isJobAttempt = (value: unknown): value is JobAttempt =>
  isRecord(value) &&
  typeof value.attempt === "number" &&
  stringField(value, "status") !== undefined &&
  stringField(value, "startedAt") !== undefined &&
  isOptionalString(value.finishedAt) &&
  isOptionalString(value.error);

const isJobIncident = (value: unknown): value is JobIncident =>
  isRecord(value) &&
  stringField(value, "id") !== undefined &&
  stringField(value, "kind") !== undefined &&
  stringField(value, "status") !== undefined &&
  isOptionalString(value.detail) &&
  stringField(value, "createdAt") !== undefined;

/** A job detail from the dashboard's same-origin job route. */
export const isJobView = (value: unknown): value is JobView => {
  if (!isRecord(value) || !isRecord(value.job)) {
    return false;
  }
  const { job } = value;
  return (
    stringField(job, "id") !== undefined &&
    stringField(job, "status") !== undefined &&
    stringField(job, "createdAt") !== undefined &&
    stringField(job, "updatedAt") !== undefined &&
    typeof job.maxAttempts === "number" &&
    Array.isArray(value.attempts) &&
    value.attempts.every((attempt: unknown) => isJobAttempt(attempt)) &&
    Array.isArray(value.incidents) &&
    value.incidents.every((incident: unknown) => isJobIncident(incident))
  );
};
