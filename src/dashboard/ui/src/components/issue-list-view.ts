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
import { issueNumber } from "./issue-prefill.js";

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

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; max-width: 980px; }
  [hidden], :host([hidden]) { display: none; }
  button {
    border: 0; border-radius: 7px; background: var(--bg-elev); color: var(--fg);
    cursor: pointer; font: inherit; padding: 6px 10px; font-size: 13px;
  }
  button:hover { background: var(--hover); }
  button:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .filter-controls { margin: 0 0 10px; }
  .filter-controls > summary { cursor: pointer; color: var(--fg-muted); font-size: 12px; padding-block: 3px; }
  .filter-controls > summary .summary { float: inline-end; font-variant-numeric: tabular-nums; }
  .toolbar { display: flex; gap: 8px; margin-block-start: 5px; }
  .search { flex: 1 1 auto; min-width: 0; }
  .search input {
    width: 100%; background: var(--bg-elev); color: var(--fg); border: 0;
    border-radius: var(--radius); padding: 8px 10px; font: inherit; font-size: 13px;
  }
  .search input::placeholder { color: var(--fg-muted); }
  .refresh { flex: 0 0 auto; color: var(--accent); }
  .label-filter { display: flex; flex-wrap: wrap; gap: 6px; margin-block: 8px; }
  .label-chip { background: var(--bg); color: var(--fg-muted); }
  .label-chip[aria-pressed="true"] { background: var(--selected); color: var(--fg); }
  .status, .empty { color: var(--fg-muted); font-size: 12px; }
  .empty { margin: 0; padding: 16px; background: var(--bg-elev); border-radius: var(--radius); }
  .failure { display: grid; gap: 8px; justify-items: start; }
  .failure p { color: var(--danger); margin: 0; overflow-wrap: anywhere; }
  .issues { display: grid; gap: 8px; min-width: 0; }
  details[data-group] { margin-bottom: 8px; }
  details[data-group] > summary {
    --tint: var(--status-color, var(--fg-muted));
    cursor: pointer; color: var(--fg); font-size: 13px; padding: 7px 10px;
    border-radius: 8px; background: color-mix(in srgb, var(--tint) 12%, var(--bg-elev));
  }
  details[data-group] > summary:hover { background: color-mix(in srgb, var(--tint) 20%, var(--bg-elev)); }
  details[data-group] > summary::marker { color: var(--tint); }
  .running { --status-color: var(--accent); }
  .completed { --status-color: var(--success); }
  .failed { --status-color: var(--danger); }
  .queued { --status-color: var(--fg-muted); }
  summary .hp-icon { width: 16px; height: 16px; vertical-align: middle; margin-inline: 4px 7px; }
  summary .count { float: inline-end; font-variant-numeric: tabular-nums; color: var(--fg-muted); }
  details .list { margin-top: 7px; display: grid; gap: 1px; list-style: none; padding: 0; }
  .issue { padding: 7px 10px 7px 20px; border-radius: 7px; min-width: 0; }
  .issue:hover { background: var(--hover); }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: nowrap; min-width: 0; }
  .row-icon { display: inline-flex; color: var(--fg-muted); flex: 0 0 auto; }
  .row-icon .hp-icon { width: 16px; height: 16px; }
  [data-icon="running"] { color: var(--running, var(--accent)); }
  [data-icon="completed"] { color: var(--success); }
  [data-icon="failed"] { color: var(--danger); }
  [data-icon="queued"] { color: var(--fg-muted); }
  .number { color: var(--fg-muted); font: 11px var(--mono); flex: 0 0 auto; }
  .title {
    color: var(--fg); font-weight: 600; text-decoration: none; flex: 1 1 auto;
    min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .title:hover { color: var(--accent); }
  .labels { display: flex; flex: 0 1 auto; gap: 6px; min-width: 0; overflow: hidden; }
  .label {
    flex: 0 0 auto; background: var(--bg); color: var(--fg-muted);
    border-radius: 999px; padding: 2px 8px; font-size: 12px; white-space: nowrap;
  }
  .chip { flex: 0 0 auto; font-size: 12px; padding: 3px 9px; border-radius: 999px; }
  .chip.running { background: color-mix(in srgb, var(--running) 18%, var(--bg)); color: var(--running); }
  .chip.completed { background: color-mix(in srgb, var(--success) 18%, var(--bg)); color: var(--success); }
  .chip.failed { background: color-mix(in srgb, var(--danger) 18%, var(--bg)); color: var(--danger); }
  .row-date { color: var(--fg-muted); font-size: 12px; flex: 0 0 auto; }
  .orchestrate {
    display: inline-flex; align-items: center; justify-content: center;
    flex: 0 0 auto; padding: 4px; background: transparent; color: var(--accent);
  }
  .orchestrate:hover { background: var(--hover); }
  .orchestrate .hp-icon { width: 16px; height: 16px; }
`;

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
  <div class="issues">${ISSUE_GROUP_ORDER.map((status) => groupMarkup(status)).join("")}</div>`;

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

const issueRowMarkup = (
  issue: ListedIssue,
  linked: LinkedOrchestration | undefined,
): string => {
  const labels = issue.labels
    .map((label) => `<span class="label">${esc(label)}</span>`)
    .join("");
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
      ${chip}
      ${date}
      <button type="button" class="orchestrate" data-action="orchestrate" aria-label="Orchestrate #${esc(issueNumber(issue.ref))} ${esc(issue.title)}" title="Orchestrate">${icon("play")}</button>
    </div>
  </li>`;
};

export const issueRowsMarkup = (
  issues: readonly ListedIssue[],
  linked: ReadonlyMap<string, LinkedOrchestration>,
): string =>
  issues.map((issue) => issueRowMarkup(issue, linked.get(issue.ref))).join("");

export const renderIssueGroups = (
  root: ParentNode,
  issues: readonly ListedIssue[],
  linked: ReadonlyMap<string, LinkedOrchestration>,
): void => {
  const groups = groupIssues(issues, linked);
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
    mustQuery(section, ".list", HTMLUListElement).innerHTML = issueRowsMarkup(
      grouped,
      linked,
    );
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
