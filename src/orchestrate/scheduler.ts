import { z } from "zod";
import type { OrchestrateTask } from "./config.js";

/** The Standard Schema for the planner's `<plan>` payload. */
export const planSchema = z.object({
  tasks: z.array(
    z.object({
      key: z.string().min(1),
      title: z.string().min(1),
      body: z.string().min(1),
      acceptance: z.array(z.string()).default([]),
      dependsOn: z.array(z.string()).default([]),
      branch: z.string().min(1),
    }),
  ),
});

/** A complete, single deliverable supplied directly by the caller. */
export const directTaskSchema = z.strictObject({
  key: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u),
  title: z.string().trim().min(1),
  body: z.string().trim().min(1),
  acceptance: z.array(z.string().trim().min(1)).min(1),
});

export const encodeDirectTask = (
  task: z.infer<typeof directTaskSchema>,
): string => JSON.stringify(task);

export const parseDirectTaskDocument = (document: string): OrchestrateTask => {
  const task = directTaskSchema.parse(JSON.parse(document));
  return {
    ...task,
    branch: `sandcastle/task-${task.key}`,
    dependsOn: [],
  };
};

/**
 * Validate the planner's output and its dependency graph: unique keys, known
 * dependencies and no cycles. `Output.object` has already checked the shape;
 * this checks the relationships the scheduler relies on.
 */
export const parsePlan = (input: unknown): readonly OrchestrateTask[] => {
  const parsed = planSchema.parse(input);
  const byKey = new Map(parsed.tasks.map((task) => [task.key, task]));
  if (byKey.size !== parsed.tasks.length) {
    throw new Error("The plan contains duplicate task keys.");
  }
  for (const task of parsed.tasks) {
    for (const dependency of task.dependsOn) {
      if (!byKey.has(dependency)) {
        throw new Error(
          `Task ${task.key} depends on unknown task ${dependency}.`,
        );
      }
    }
  }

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
    for (const dependency of byKey.get(key)?.dependsOn ?? []) {
      visit(dependency);
    }
    visiting.delete(key);
    visited.add(key);
  };
  for (const task of parsed.tasks) {
    visit(task.key);
  }
  return parsed.tasks.map((task) => ({
    key: task.key,
    title: task.title,
    body: task.body,
    acceptance: task.acceptance,
    dependsOn: task.dependsOn,
    branch: task.branch,
  }));
};

/**
 * Group tasks into waves. A task enters a wave only after every dependency
 * has completed in an earlier wave, and each wave contains at most `cap`
 * tasks. Input order is stable within a wave.
 */
export const planOrchestrationWaves = (
  tasks: readonly OrchestrateTask[],
  cap: number,
): readonly (readonly OrchestrateTask[])[] => {
  const byKey = new Map(tasks.map((task) => [task.key, task]));
  if (byKey.size !== tasks.length) {
    throw new Error("The plan contains duplicate task keys.");
  }
  for (const task of tasks) {
    for (const dependency of task.dependsOn) {
      if (!byKey.has(dependency)) {
        throw new Error(
          `Task ${task.key} depends on unknown task ${dependency}.`,
        );
      }
    }
  }

  const limit = Math.max(1, Math.floor(cap));
  const remaining = [...tasks];
  const completed = new Set<string>();
  const waves: OrchestrateTask[][] = [];
  while (remaining.length > 0) {
    const ready = remaining.filter((task) =>
      task.dependsOn.every((dependency) => completed.has(dependency)),
    );
    if (ready.length === 0) {
      throw new Error("The plan has a dependency cycle.");
    }
    const wave = ready.slice(0, limit);
    waves.push(wave);
    for (const task of wave) {
      completed.add(task.key);
    }
    for (let index = remaining.length - 1; index >= 0; index--) {
      if (completed.has(remaining[index]?.key ?? "")) {
        remaining.splice(index, 1);
      }
    }
  }
  return waves;
};
