import type {
  ListedIssue,
  PublishNodeResult,
  PublishNodeStatus,
  WorkGraph,
} from "../types.js";

export interface PublishDraft {
  readonly id: string;
  readonly title: string;
  readonly group: boolean;
}

/** The drafts below one tracker issue that a publish action would create. */
export interface PublishPlan {
  readonly rootId: string;
  readonly drafts: readonly PublishDraft[];
}

const escape = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** Published sub-issues are nested under their parent, not listed twice. */
export const topLevelIssues = (
  issues: readonly ListedIssue[],
  graph: WorkGraph | undefined,
): readonly ListedIssue[] => {
  const nested = new Set(
    (graph?.nodes ?? []).flatMap((node) =>
      node.issueRef === undefined || node.parentId === undefined
        ? []
        : [node.issueRef],
    ),
  );
  return issues.filter((issue) => !nested.has(issue.ref));
};

/**
 * The drafts each tracker issue would publish. A published sub-issue can still
 * own drafts, so the walk continues through it.
 */
export const publishPlans = (
  graph: WorkGraph | undefined,
): ReadonlyMap<string, PublishPlan> => {
  const plans = new Map<string, PublishPlan>();
  if (graph === undefined) {
    return plans;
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
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const draftsBelow = (id: string): readonly PublishDraft[] => {
    const drafts: PublishDraft[] = [];
    const visit = (parentId: string): void => {
      for (const childId of children.get(parentId) ?? []) {
        const child = byId.get(childId);
        if (child === undefined) {
          continue;
        }
        if (child.issueRef === undefined) {
          drafts.push({
            id: child.id,
            title: child.title,
            group: (children.get(child.id) ?? []).length > 0,
          });
        }
        visit(child.id);
      }
    };
    visit(id);
    return drafts;
  };
  for (const node of graph.nodes) {
    if (node.issueRef === undefined) {
      continue;
    }
    const drafts = draftsBelow(node.id);
    if (drafts.length > 0) {
      plans.set(node.issueRef, { rootId: node.id, drafts });
    }
  }
  return plans;
};

export const publishDraftsMarkup = (drafts: readonly PublishDraft[]): string =>
  drafts
    .map(
      (draft) =>
        `<li class="publish-draft ${draft.group ? "group" : "deliverable"}"><span class="publish-kind">${draft.group ? "Group" : "Deliverable"}</span><span class="publish-draft-title">${escape(draft.title)}</span></li>`,
    )
    .join("");

const PUBLISH_STATUS_LABELS: Record<PublishNodeStatus, string> = {
  published: "Published",
  "already-linked": "Already linked",
  skipped: "Skipped",
  failed: "Failed",
};

const referenceMarkup = (result: PublishNodeResult): string => {
  if (result.url !== undefined) {
    return `<a href="${escape(result.url)}" target="_blank" rel="noopener noreferrer">${escape(result.issueRef ?? "Open")}</a>`;
  }
  return result.issueRef === undefined
    ? ""
    : `<code>${escape(result.issueRef)}</code>`;
};

const failureMarkup = (result: PublishNodeResult): string =>
  result.error === undefined
    ? ""
    : `<p class="publish-failure">${escape(result.error)}</p>`;

export const publishResultsMarkup = (
  results: readonly PublishNodeResult[],
): string =>
  results
    .map(
      (result) =>
        `<li class="publish-result ${result.status}"><span class="publish-status">${PUBLISH_STATUS_LABELS[result.status]}</span><span class="publish-result-title">${escape(result.title)}</span>${referenceMarkup(result)}${failureMarkup(result)}</li>`,
    )
    .join("");
