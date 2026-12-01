import { groupRuns } from "../group-runs.js";
import type {
  DashboardRun,
  ListedIssue,
  OrchestrationPlan,
  RunStatus,
} from "../types.js";
import { issueNumber } from "./issue-prefill.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; max-width: 980px; }
  [hidden], :host([hidden]) { display: none; }
  .header { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
  h2 { margin: 0; font-size: 22px; letter-spacing: -.02em; }
  h2:focus { outline: none; }
  .summary { color: var(--fg-muted); font-size: 13px; margin: 0 0 12px; }
  button {
    border: 0; border-radius: 7px; background: var(--bg-elev); color: var(--fg);
    cursor: pointer; font: inherit; padding: 6px 10px; font-size: 13px;
  }
  button:hover { background: var(--hover); }
  button:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .refresh { color: var(--accent); }
  .filters { display: grid; gap: 10px; margin-bottom: 14px; }
  .label-filter { display: flex; flex-wrap: wrap; gap: 6px; }
  .label-chip { background: var(--bg); color: var(--fg-muted); }
  .label-chip[aria-pressed="true"] { background: var(--selected); color: var(--fg); }
  .search input {
    width: 100%; background: var(--bg-elev); color: var(--fg); border: 0;
    border-radius: var(--radius); padding: 8px 10px; font: inherit; font-size: 13px;
  }
  .issues { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
  .issue { background: var(--bg-elev); border-radius: var(--radius); padding: 12px 14px; display: grid; gap: 8px; }
  .issue-main { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
  .number { color: var(--fg-muted); font-variant-numeric: tabular-nums; }
  .title { color: var(--fg); font-weight: 600; text-decoration: none; flex: 1 1 260px; overflow-wrap: anywhere; }
  .title:hover { color: var(--accent); }
  .labels { display: flex; flex-wrap: wrap; gap: 6px; }
  .label { background: var(--bg); color: var(--fg-muted); border-radius: 999px; padding: 2px 8px; font-size: 12px; }
  .chip { font-size: 12px; padding: 3px 9px; border-radius: 999px; }
  .chip.running { background: color-mix(in srgb, var(--running) 18%, var(--bg)); color: var(--running); }
  .chip.completed { background: color-mix(in srgb, var(--success) 18%, var(--bg)); color: var(--success); }
  .chip.failed { background: color-mix(in srgb, var(--danger) 18%, var(--bg)); color: var(--danger); }
  .orchestrate { background: var(--accent); color: var(--accent-fg); font-weight: 600; }
  .status, .empty { color: var(--fg-muted); font-size: 13px; }
  .failure { display: grid; gap: 8px; justify-items: start; }
  .failure p { color: var(--danger); margin: 0; overflow-wrap: anywhere; }
`;

export const ISSUE_LIST_MARKUP = `<style>${styles}</style>
  <div class="header">
    <h2 tabindex="-1">Issues</h2>
    <button class="refresh" type="button">Refresh</button>
  </div>
  <p class="summary"></p>
  <div class="filters">
    <div class="label-filter" role="group" aria-label="Filter by label"></div>
    <label class="search"><input type="search" aria-label="Search issues" placeholder="Search issues…"></label>
  </div>
  <p class="status" role="status" hidden>Loading issues…</p>
  <div class="failure" hidden>
    <p class="error" role="alert"></p>
    <button class="retry" type="button">Retry</button>
  </div>
  <ul class="issues"></ul>
  <p class="empty" hidden>No open issues.</p>`;

/** The three states an issue row shows for a linked orchestration. */
export type IssueRunStatus = "running" | "completed" | "failed";

export interface LinkedOrchestration {
  readonly orchestrationId: string;
  readonly status: IssueRunStatus;
}

const STATUS_LABELS: Record<IssueRunStatus, string> = {
  running: "Running",
  completed: "Completed",
  failed: "Failed",
};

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
  return `<li class="issue" data-ref="${esc(issue.ref)}">
    <div class="issue-main">
      <span class="number">#${esc(issueNumber(issue.ref))}</span>
      <a class="title" href="${esc(issue.url)}" target="_blank" rel="noopener noreferrer">${esc(issue.title)}</a>
      ${chip}
      <button type="button" class="orchestrate" data-action="orchestrate">Orchestrate</button>
    </div>
    <div class="labels">${labels}</div>
  </li>`;
};

export const issueRowsMarkup = (
  issues: readonly ListedIssue[],
  linked: ReadonlyMap<string, LinkedOrchestration>,
): string =>
  issues.map((issue) => issueRowMarkup(issue, linked.get(issue.ref))).join("");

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
