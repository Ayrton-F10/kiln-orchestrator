import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import type { OrchestrationPlan } from "./types.js";
import type { WorkGraphError, WorkGraphNode } from "./work-graph.js";
import { upsertWorkGraphNodes } from "./work-graph-store.js";

const rootId = (plan: OrchestrationPlan): string =>
  plan.issueRef === undefined
    ? `implementation:${plan.orchestrationId}`
    : `issue:${plan.issueRef}`;

/**
 * Project a declared plan into graph nodes: one issue root, then one
 * sub-issue per deliverable, with the plan's dependencies as edges.
 */
export const planWorkGraphNodes = (
  plan: OrchestrationPlan,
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
  const tasks = plan.tasks.map((task) => ({
    id: `${root}/${task.key}`,
    parentId: root,
    contentSource: "local" as const,
    title: task.title,
    body: task.body,
    acceptance: task.acceptance,
    dependsOn: task.dependsOn.map((dependency) => `${root}/${dependency}`),
    branch: task.branch,
  }));
  return [rootNode, ...tasks];
};

/** Merge one plan's issue tree into the workspace's work graph. */
export const upsertPlanWorkGraph = (
  cwd: string,
  plan: OrchestrationPlan,
): Effect.Effect<void, WorkGraphError, FileSystem.FileSystem> =>
  upsertWorkGraphNodes(cwd, planWorkGraphNodes(plan)).pipe(Effect.asVoid);
