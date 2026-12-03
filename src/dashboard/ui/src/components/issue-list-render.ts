import { mustQuery } from "../dom.js";
import type {
  DashboardRun,
  ListedIssue,
  OrchestrationPlan,
  WorkGraph,
} from "../types.js";
import {
  filterIssues,
  labelChipsMarkup,
  linkedOrchestrations,
  renderIssueGroups,
  summaryText,
  uniqueLabels,
} from "./issue-list-view.js";

/** Everything the Issues view needs to paint its current state. */
export interface IssueListRenderState {
  readonly root: ShadowRoot;
  readonly issues: readonly ListedIssue[];
  readonly graph: WorkGraph | undefined;
  readonly plans: readonly OrchestrationPlan[];
  readonly runs: readonly DashboardRun[];
  readonly query: string;
  readonly label: string;
  readonly error: string;
  readonly loading: boolean;
}

/** Count the direct sub-issues each tracker issue owns in the work graph. */
export const subIssueCounts = (
  graph: WorkGraph | undefined,
): ReadonlyMap<string, number> => {
  const counts = new Map<string, number>();
  if (graph === undefined) {
    return counts;
  }
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  for (const node of graph.nodes) {
    if (node.parentId === undefined) {
      continue;
    }
    const parent = byId.get(node.parentId);
    if (parent?.issueRef !== undefined) {
      counts.set(parent.issueRef, (counts.get(parent.issueRef) ?? 0) + 1);
    }
  }
  return counts;
};

/** Paint the Issues view and return the label after any staleness reset. */
export const renderIssueList = (state: IssueListRenderState): string => {
  const labels = uniqueLabels(state.issues);
  const label =
    state.label !== "" && !labels.includes(state.label) ? "" : state.label;
  const visible = filterIssues(state.issues, state.query, label);
  mustQuery(state.root, ".label-filter", HTMLElement).innerHTML =
    labelChipsMarkup(labels, label);
  mustQuery(state.root, ".summary", HTMLElement).textContent = summaryText(
    state.issues.length,
    visible.length,
    state.loading,
  );
  mustQuery(state.root, ".status", HTMLElement).hidden = !state.loading;
  mustQuery(state.root, ".failure", HTMLElement).hidden =
    state.loading || state.error === "";
  mustQuery(state.root, ".error", HTMLElement).textContent = state.error;
  renderIssueGroups(state.root, {
    issues: visible,
    linked: linkedOrchestrations(state.plans, state.runs),
    subIssues: subIssueCounts(state.graph),
  });
  const empty = mustQuery(state.root, ".empty", HTMLElement);
  empty.textContent =
    state.issues.length === 0 ? "No open issues." : "No issues match.";
  empty.hidden = state.loading || state.error !== "" || visible.length > 0;
  return label;
};
