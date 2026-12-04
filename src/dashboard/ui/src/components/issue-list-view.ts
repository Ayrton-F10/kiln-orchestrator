import { icon } from "../dashboard-icons.js";
import { mustQuery } from "../dom.js";
import { formatRunDay } from "../format-run-time.js";
import { groupRuns } from "../group-runs.js";
import type {
  DashboardRun,
  ListedIssue,
  OrchestrationPlan,
  RunStatus,
} from "../types.js";
import type { PublishPlan } from "./issue-list-publish.js";
import { issueNumber } from "./issue-prefill.js";

import { ISSUE_LIST_STYLES } from "./issue-list-styles.js";

export type IssueRunStatus = "running" | "completed" | "failed";

export interface LinkedOrchestration {
  readonly orchestrationId: string;
  readonly status: IssueRunStatus;
}

export const ISSUE_GROUP_ORDER = [
  "running",
  "failed",
  "queued",
  "completed",
] as const;
export type IssueGroupStatus = (typeof ISSUE_GROUP_ORDER)[number];

export const ISSUE_GROUP_LABELS: Record<IssueGroupStatus, string> = {
  running: "Running",
  failed: "Failed",
  queued: "Not started",
  completed: "Completed",
};

const STATUS_LABELS: Record<IssueRunStatus, string> = {
  running: "Running",
  completed: "Completed",
  failed: "Failed",
};

const styles = ISSUE_LIST_STYLES;

const groupMarkup = (status: IssueGroupStatus): string =>
  `<details data-group="${status}" open hidden>
    <summary class="${status}">${icon(status)}${ISSUE_GROUP_LABELS[status]}<span class="count"></span></summary>
    <ul class="list"></ul>
  </details>`;

export const ISSUE_LIST_MARKUP = `<style>${styles}</style>
  <details class="filter-controls" open>
    <summary>Filters<span class="summary"></span></summary>
    <div class="toolbar">
      <label class="search"><input type="search" aria-label="Search issues" placeholder="Search issues…"></label>
      <button class="refresh" type="button">Refresh</button>
    </div>
    <div class="label-filter" role="group" aria-label="Filter by label"></div>
  </details>
  <p class="status" role="status" hidden>Loading issues…</p>
  <div class="failure" hidden>
    <p class="error" role="alert"></p>
  </div>
  <p class="empty" hidden>No open issues.</p>
  <div class="issues">${ISSUE_GROUP_ORDER.map((status) => groupMarkup(status)).join("")}</div>
  <dialog class="publish-dialog" aria-labelledby="publish-heading">
    <form method="dialog" class="publish-panel">
      <h2 id="publish-heading">Publish sub-issues</h2>
      <p class="publish-intro"></p>
      <ul class="publish-list"></ul>
      <div class="publish-results" hidden></div>
      <p class="publish-error" role="alert" hidden></p>
      <menu>
        <button type="button" class="publish-close">Close</button>
        <button type="button" class="publish-confirm">Publish</button>
      </menu>
    </form>
  </dialog>`;

const runStatus = (status: RunStatus): IssueRunStatus => {
  if (status === "failed" || status === "aborted") {
    return "failed";
  }
  return status === "completed" ? "completed" : "running";
};

const esc = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export const linkedOrchestrations = (
  plans: readonly OrchestrationPlan[],
  runs: readonly DashboardRun[],
): ReadonlyMap<string, LinkedOrchestration> => {
  const linked = new Map<string, LinkedOrchestration>();
  for (const group of groupRuns(runs, plans).orchestrations) {
    if (group.issueRef === undefined) {
      continue;
    }
    linked.set(group.issueRef, {
      orchestrationId: group.orchestrationId,
      status: runStatus(group.status),
    });
  }
  return linked;
};

export const issueGroupStatus = (
  linked: LinkedOrchestration | undefined,
): IssueGroupStatus => linked?.status ?? "queued";

export const groupIssues = (
  issues: readonly ListedIssue[],
  linked: ReadonlyMap<string, LinkedOrchestration>,
): ReadonlyMap<IssueGroupStatus, readonly ListedIssue[]> => {
  const groups = new Map<IssueGroupStatus, ListedIssue[]>();
  for (const status of ISSUE_GROUP_ORDER) {
    groups.set(status, []);
  }
  for (const issue of issues) {
    groups.get(issueGroupStatus(linked.get(issue.ref)))?.push(issue);
  }
  return groups;
};

interface IssueRowInput {
  readonly issue: ListedIssue;
  readonly linked: LinkedOrchestration | undefined;
  readonly subIssues: number;
  readonly publish: PublishPlan | undefined;
}

const issueRowMarkup = ({
  issue,
  linked,
  subIssues,
  publish,
}: IssueRowInput): string => {
  const labels = issue.labels
    .map((label) => `<span class="label">${esc(label)}</span>`)
    .join("");
  const subIssueChip =
    subIssues === 0
      ? ""
      : `<span class="sub-issues">${String(subIssues)} ${subIssues === 1 ? "sub-issue" : "sub-issues"}</span>`;
  const publishChip =
    publish === undefined
      ? ""
      : `<button type="button" class="publish-drafts" data-action="publish" data-root-id="${esc(publish.rootId)}" title="Publish ${String(publish.drafts.length)} draft ${publish.drafts.length === 1 ? "sub-issue" : "sub-issues"} to the tracker" aria-label="Publish ${String(publish.drafts.length)} draft ${publish.drafts.length === 1 ? "sub-issue" : "sub-issues"}">Publish ${String(publish.drafts.length)}</button>`;
  const chip =
    linked === undefined
      ? ""
      : `<button type="button" class="chip ${linked.status}" data-orchestration-id="${esc(linked.orchestrationId)}">${STATUS_LABELS[linked.status]}</button>`;
  const date =
    issue.updatedAt === undefined
      ? ""
      : `<time class="row-date" datetime="${esc(issue.updatedAt)}">${formatRunDay(issue.updatedAt)}</time>`;
  return `<li class="issue" data-ref="${esc(issue.ref)}">
    <div class="row">
      <span class="row-icon">${icon(issueGroupStatus(linked))}</span>
      <code class="number">#${esc(issueNumber(issue.ref))}</code>
      <a class="title" href="${esc(issue.url)}" target="_blank" rel="noopener noreferrer">${esc(issue.title)}</a>
      <span class="labels">${labels}</span>
      ${subIssueChip}
      ${publishChip}
      ${chip}
      ${date}
      <button type="button" class="orchestrate" data-action="orchestrate" aria-label="Orchestrate #${esc(issueNumber(issue.ref))} ${esc(issue.title)}" title="Orchestrate">${icon("play")}</button>
    </div>
  </li>`;
};

export interface IssueGroupRenderInput {
  readonly issues: readonly ListedIssue[];
  readonly linked: ReadonlyMap<string, LinkedOrchestration>;
  readonly subIssues: ReadonlyMap<string, number>;
  readonly publish: ReadonlyMap<string, PublishPlan>;
}

export const issueRowsMarkup = (input: IssueGroupRenderInput): string =>
  input.issues
    .map((issue) =>
      issueRowMarkup({
        issue,
        linked: input.linked.get(issue.ref),
        subIssues: input.subIssues.get(issue.ref) ?? 0,
        publish: input.publish.get(issue.ref),
      }),
    )
    .join("");

export const renderIssueGroups = (
  root: ParentNode,
  input: IssueGroupRenderInput,
): void => {
  const groups = groupIssues(input.issues, input.linked);
  for (const status of ISSUE_GROUP_ORDER) {
    const section = mustQuery(
      root,
      `details[data-group="${status}"]`,
      HTMLDetailsElement,
    );
    const grouped = groups.get(status) ?? [];
    section.hidden = grouped.length === 0;
    mustQuery(section, ".count", HTMLElement).textContent = String(
      grouped.length,
    );
    mustQuery(section, ".list", HTMLUListElement).innerHTML = issueRowsMarkup({
      ...input,
      issues: grouped,
    });
  }
};

export const labelChipsMarkup = (
  labels: readonly string[],
  active: string,
): string =>
  labels
    .map(
      (label) =>
        `<button type="button" class="label-chip" data-label="${esc(label)}" aria-pressed="${String(label === active)}">${esc(label)}</button>`,
    )
    .join("");

export const uniqueLabels = (issues: readonly ListedIssue[]): string[] => {
  const labels = new Set<string>();
  for (const issue of issues) {
    for (const label of issue.labels) {
      labels.add(label);
    }
  }
  return [...labels].toSorted((left, right) => left.localeCompare(right));
};

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : "Could not load issues.";

export const filterIssues = (
  issues: readonly ListedIssue[],
  query: string,
  label: string,
): readonly ListedIssue[] =>
  issues.filter(
    (issue) =>
      (label === "" || issue.labels.includes(label)) &&
      (query === "" ||
        `${issue.ref} ${issue.title} ${issue.labels.join(" ")}`
          .toLowerCase()
          .includes(query)),
  );

export const summaryText = (
  total: number,
  visible: number,
  loading: boolean,
): string => {
  if (loading) {
    return "Loading issues…";
  }
  if (total === 0) {
    return "";
  }
  if (visible === total) {
    return `${String(total)} open ${total === 1 ? "issue" : "issues"}`;
  }
  return `${String(visible)} of ${String(total)} open issues`;
};
