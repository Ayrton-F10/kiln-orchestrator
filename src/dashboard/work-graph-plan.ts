import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import type { PlanNode } from "../orchestrate/plan-tree.js";
import type { OrchestrationPlan, OrchestrationPlanTask } from "./types.js";
import type { WorkGraphError, WorkGraphNode } from "./work-graph.js";
import { upsertWorkGraphNodes } from "./work-graph-store.js";

const rootId = (plan: OrchestrationPlan): string =>
  plan.issueRef === undefined
    ? `implementation:${plan.orchestrationId}`
    : `issue:${plan.issueRef}`;

const isGroup = (node: PlanNode): boolean =>
  node.children !== undefined && node.children.length > 0;

const projectTree = (
  root: string,
  nodes: readonly PlanNode[],
  parentId: string,
): readonly WorkGraphNode[] =>
  nodes.flatMap((node) => {
    const id = `${root}/${node.key}`;
    const shared = {
      id,
      parentId,
      contentSource: "local" as const,
      title: node.title,
      acceptance: isGroup(node) ? [] : node.acceptance,
      dependsOn: node.dependsOn.map((dependency) => `${root}/${dependency}`),
    };
    const graphNode: WorkGraphNode = isGroup(node)
      ? shared
      : {
          ...shared,
          ...(node.body === undefined ? {} : { body: node.body }),
          ...(node.branch === undefined ? {} : { branch: node.branch }),
        };
    return [graphNode, ...projectTree(root, node.children ?? [], id)];
  });

const projectTasks = (
  root: string,
  tasks: readonly OrchestrationPlanTask[],
): readonly WorkGraphNode[] =>
  tasks.map((task) => ({
    id: `${root}/${task.key}`,
    parentId: root,
    contentSource: "local",
    title: task.title,
    body: task.body,
    acceptance: task.acceptance,
    dependsOn: task.dependsOn.map((dependency) => `${root}/${dependency}`),
    branch: task.branch,
  }));

/**
 * Project a declared plan into graph nodes: one issue root, then the plan's
 * tree. A group becomes a node with no work of its own; its children hang from
 * it. Without a tree, each deliverable hangs directly from the root.
 */
export const planWorkGraphNodes = (
  plan: OrchestrationPlan,
  tree?: readonly PlanNode[],
): readonly WorkGraphNode[] => {
  const root = rootId(plan);
  const rootNode: WorkGraphNode = {
    id: root,
    ...(plan.issueRef === undefined ? {} : { issueRef: plan.issueRef }),
    contentSource: plan.issueRef === undefined ? "local" : "tracker",
    title: plan.issue?.title ?? plan.name,
    acceptance: [],
    dependsOn: [],
  };
  const children =
    tree === undefined
      ? projectTasks(root, plan.tasks)
      : projectTree(root, tree, root);
  return [rootNode, ...children];
};

/** Merge one plan's issue tree into the workspace's work graph. */
export const upsertPlanWorkGraph = (
  cwd: string,
  plan: OrchestrationPlan,
  tree?: readonly PlanNode[],
): Effect.Effect<void, WorkGraphError, FileSystem.FileSystem> =>
  upsertWorkGraphNodes(cwd, planWorkGraphNodes(plan, tree)).pipe(Effect.asVoid);
