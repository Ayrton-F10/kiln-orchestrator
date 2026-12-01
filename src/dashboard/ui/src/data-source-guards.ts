import { isOptionalString, isRecord, stringField } from "./dom.js";
import type { DashboardState, IssuesResult, ListedIssue } from "./types.js";

export const isDashboardState = (value: unknown): value is DashboardState =>
  isRecord(value) && Array.isArray(value.runs);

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
