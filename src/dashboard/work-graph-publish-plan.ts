import type { WorkGraphNode } from "./work-graph.js";

const childrenById = (
  nodes: readonly WorkGraphNode[],
): ReadonlyMap<string, readonly WorkGraphNode[]> => {
  const children = new Map<string, WorkGraphNode[]>();
  for (const node of nodes) {
    if (node.parentId === undefined) {
      continue;
    }
    const siblings = children.get(node.parentId) ?? [];
    siblings.push(node);
    children.set(node.parentId, siblings);
  }
  return children;
};

/** Every node below the root, depth-first and parents before children. */
export const descendantsOf = (
  nodes: readonly WorkGraphNode[],
  rootId: string,
): readonly WorkGraphNode[] => {
  const children = childrenById(nodes);
  const result: WorkGraphNode[] = [];
  const visit = (id: string): void => {
    for (const child of children.get(id) ?? []) {
      result.push(child);
      visit(child.id);
    }
  };
  visit(rootId);
  return result;
};

const acceptanceMarkup = (acceptance: readonly string[]): string =>
  acceptance.length === 0
    ? ""
    : `\n\n## Acceptance criteria\n${acceptance
        .map((item) => `- [ ] ${item}`)
        .join("\n")}`;

export const draftBody = (node: WorkGraphNode, childCount: number): string =>
  childCount === 0
    ? `${node.body ?? node.title}${acceptanceMarkup(node.acceptance)}`
    : `Tracks ${String(childCount)} sub-issue${childCount === 1 ? "" : "s"}. Execution and dependencies are managed by Kiln.`;

export const publishedNode = (
  node: WorkGraphNode,
  issueRef: string,
): WorkGraphNode => ({
  id: node.id,
  issueRef,
  contentSource: "tracker",
  title: node.title,
  acceptance: node.acceptance,
  dependsOn: node.dependsOn,
  ...(node.parentId === undefined ? {} : { parentId: node.parentId }),
  ...(node.branch === undefined ? {} : { branch: node.branch }),
});

export const childCountsOf = (
  nodes: readonly WorkGraphNode[],
): ReadonlyMap<string, number> => {
  const counts = new Map<string, number>();
  for (const node of nodes) {
    if (node.parentId !== undefined) {
      counts.set(node.parentId, (counts.get(node.parentId) ?? 0) + 1);
    }
  }
  return counts;
};

export const refsById = (
  nodes: readonly WorkGraphNode[],
): Map<string, string> =>
  new Map(
    nodes.flatMap((node) =>
      node.issueRef === undefined ? [] : [[node.id, node.issueRef] as const],
    ),
  );
