import { mustQuery } from "../dom.js";
import type {
  DashboardRun,
  ListedIssue,
  OrchestrationPlan,
  WorkGraph,
} from "../types.js";
import type { PublishPlan } from "./issue-list-publish.js";
import { topLevelIssues } from "./issue-list-publish.js";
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
  readonly canPublish: boolean;
  readonly publish: ReadonlyMap<string, PublishPlan>;
}

/** Count every node below each tracker issue, groups included. */
export const subIssueCounts = (
  graph: WorkGraph | undefined,
): ReadonlyMap<string, number> => {
  const counts = new Map<string, number>();
  if (graph === undefined) {
    return counts;
  }
  const children = new Map<string, string[]>();
  for (const node of graph.nodes) {
    if (node.parentId === undefined) {
      continue;
    }
    const siblings = children.get(node.parentId) ?? [];
    siblings.push(node.id);
    children.set(node.parentId, siblings);
  }
  const countBelow = (id: string): number =>
    (children.get(id) ?? []).reduce(
      (total, child) => total + 1 + countBelow(child),
      0,
    );
  for (const node of graph.nodes) {
    if (node.issueRef !== undefined) {
      counts.set(node.issueRef, countBelow(node.id));
    }
  }
  return counts;
};

/** Paint the Issues view and return the label after any staleness reset. */
export const renderIssueList = (state: IssueListRenderState): string => {
  const topLevel = topLevelIssues(state.issues, state.graph);
  const labels = uniqueLabels(topLevel);
  const label =
    state.label !== "" && !labels.includes(state.label) ? "" : state.label;
  const visible = filterIssues(topLevel, state.query, label);
  mustQuery(state.root, ".label-filter", HTMLElement).innerHTML =
    labelChipsMarkup(labels, label);
  mustQuery(state.root, ".summary", HTMLElement).textContent = summaryText(
    topLevel.length,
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
    publish: state.canPublish ? state.publish : new Map(),
  });
  const empty = mustQuery(state.root, ".empty", HTMLElement);
  empty.textContent =
    topLevel.length === 0 ? "No open issues." : "No issues match.";
  empty.hidden = state.loading || state.error !== "" || visible.length > 0;
  return label;
};
