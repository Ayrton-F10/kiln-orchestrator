import { z } from "zod";
import type { OrchestrateTask } from "./config.js";

/**
 * One node in the planner's tree. A node with children is a group: the
 * scheduler expands it and never implements it. A leaf is a deliverable, with
 * a body and a branch.
 */
export interface PlanNode {
  readonly key: string;
  readonly title: string;
  readonly body?: string;
  readonly acceptance: readonly string[];
  readonly dependsOn: readonly string[];
  readonly branch?: string;
  readonly children?: readonly PlanNode[];
}

const planNodeSchema: z.ZodType<PlanNode> = z.lazy(() =>
  z.object({
    key: z.string().min(1),
    title: z.string().min(1),
    body: z.string().min(1).optional(),
    acceptance: z.array(z.string()).default([]),
    dependsOn: z.array(z.string()).default([]),
    branch: z.string().min(1).optional(),
    children: z.array(planNodeSchema).optional(),
  }),
);

/** The Standard Schema for the planner's `<plan>` payload. */
export const planSchema = z.object({ tasks: z.array(planNodeSchema) });

interface TreeEntry {
  readonly node: PlanNode;
  readonly parentKey: string | undefined;
}

const isGroup = (node: PlanNode): boolean =>
  node.children !== undefined && node.children.length > 0;

const flattenTree = (
  nodes: readonly PlanNode[],
  parentKey: string | undefined,
  into: TreeEntry[],
): void => {
  for (const node of nodes) {
    into.push({ node, parentKey });
    if (isGroup(node)) {
      flattenTree(node.children ?? [], node.key, into);
    }
  }
};

const indexKeys = (
  entries: readonly TreeEntry[],
): ReadonlyMap<string, PlanNode> => {
  const byKey = new Map<string, PlanNode>();
  for (const { node } of entries) {
    if (byKey.has(node.key)) {
      throw new Error(`The plan contains duplicate task keys: ${node.key}.`);
    }
    byKey.set(node.key, node);
  }
  return byKey;
};

const assertKnownDependencies = (
  entries: readonly TreeEntry[],
  byKey: ReadonlyMap<string, PlanNode>,
): void => {
  for (const { node } of entries) {
    for (const dependency of node.dependsOn) {
      if (!byKey.has(dependency)) {
        throw new Error(
          `Task ${node.key} depends on unknown task ${dependency}.`,
        );
      }
    }
  }
};

const assertAcyclic = (
  keys: readonly string[],
  dependenciesOf: (key: string) => readonly string[],
): void => {
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (key: string): void => {
    if (visiting.has(key)) {
      throw new Error(`The plan has a dependency cycle at ${key}.`);
    }
    if (visited.has(key)) {
      return;
    }
    visiting.add(key);
    for (const dependency of dependenciesOf(key)) {
      visit(dependency);
    }
    visiting.delete(key);
    visited.add(key);
  };
  for (const key of keys) {
    visit(key);
  }
};

const assertShape = (node: PlanNode): void => {
  if (isGroup(node)) {
    if (node.body !== undefined || node.branch !== undefined) {
      throw new Error(
        `The plan group ${node.key} must not have a body or branch.`,
      );
    }
    return;
  }
  if (node.body === undefined || node.branch === undefined) {
    throw new Error(
      `The plan node ${node.key} must be a group with children or a deliverable with a body and branch.`,
    );
  }
};

const leafKeysUnder = (node: PlanNode): readonly string[] =>
  isGroup(node)
    ? (node.children ?? []).flatMap((child) => leafKeysUnder(child))
    : [node.key];

const declaredLeaves = (
  node: PlanNode,
  byKey: ReadonlyMap<string, PlanNode>,
): readonly string[] =>
  node.dependsOn.flatMap((dependency) => {
    const target = byKey.get(dependency);
    return target === undefined ? [] : leafKeysUnder(target);
  });

const dependenciesOf = (
  entry: TreeEntry,
  byKey: ReadonlyMap<string, PlanNode>,
  parentOf: ReadonlyMap<string, string | undefined>,
): readonly string[] => {
  const dependencies: string[] = [];
  const add = (keys: readonly string[]): void => {
    for (const key of keys) {
      if (!dependencies.includes(key)) {
        dependencies.push(key);
      }
    }
  };
  add(declaredLeaves(entry.node, byKey));
  let { parentKey } = entry;
  while (parentKey !== undefined) {
    const parent = byKey.get(parentKey);
    if (parent !== undefined) {
      add(declaredLeaves(parent, byKey));
    }
    parentKey = parentOf.get(parentKey);
  }
  return dependencies;
};

const toTask = (
  node: PlanNode,
  dependsOn: readonly string[],
): OrchestrateTask => {
  const { body, branch } = node;
  if (body === undefined || branch === undefined) {
    throw new Error(`The plan node ${node.key} is not a deliverable.`);
  }
  return {
    key: node.key,
    title: node.title,
    body,
    acceptance: node.acceptance,
    dependsOn,
    branch,
  };
};

/**
 * Expand a plan tree into the flat deliverables the scheduler runs. A
 * dependency on a group waits for every leaf under it, and a group's own
 * dependencies apply to every leaf inside it.
 */
export const expandPlan = (
  nodes: readonly PlanNode[],
): readonly OrchestrateTask[] => {
  const entries: TreeEntry[] = [];
  flattenTree(nodes, undefined, entries);
  const byKey = new Map(entries.map(({ node }) => [node.key, node] as const));
  const parentOf = new Map(
    entries.map(({ node, parentKey }) => [node.key, parentKey] as const),
  );
  return entries
    .filter(({ node }) => !isGroup(node))
    .map((entry) => toTask(entry.node, dependenciesOf(entry, byKey, parentOf)));
};

/**
 * Validate the planner's plan: every node is a group or a deliverable, keys
 * are unique, dependencies exist, and neither the declared graph nor the
 * expanded deliverables contain a cycle.
 */
export const parsePlan = (input: unknown): readonly PlanNode[] => {
  const parsed = planSchema.parse(input);
  const entries: TreeEntry[] = [];
  flattenTree(parsed.tasks, undefined, entries);
  for (const { node } of entries) {
    assertShape(node);
  }
  const byKey = indexKeys(entries);
  assertKnownDependencies(entries, byKey);
  assertAcyclic(
    entries.map(({ node }) => node.key),
    (key) => byKey.get(key)?.dependsOn ?? [],
  );
  const tasks = expandPlan(parsed.tasks);
  const tasksByKey = new Map(tasks.map((task) => [task.key, task]));
  assertAcyclic(
    tasks.map((task) => task.key),
    (key) => tasksByKey.get(key)?.dependsOn ?? [],
  );
  return parsed.tasks;
};
