import { z } from "zod";
import type { OrchestrateTask } from "./config.js";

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
 * Index tasks by key and check the relationships the scheduler relies on:
 * unique keys and known dependencies. `Output.object` has already checked the
 * shape; this checks the graph.
 */
const indexTaskGraph = (
  tasks: readonly OrchestrateTask[],
): ReadonlyMap<string, OrchestrateTask> => {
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
  return byKey;
};

const readyTasks = (
  remaining: readonly OrchestrateTask[],
  completed: ReadonlySet<string>,
): readonly OrchestrateTask[] =>
  remaining.filter((task) =>
    task.dependsOn.every((dependency) => completed.has(dependency)),
  );

/** The next wave: ready tasks up to the cap, or a cycle error. */
const nextWave = (
  remaining: readonly OrchestrateTask[],
  completed: ReadonlySet<string>,
  limit: number,
): readonly OrchestrateTask[] => {
  const ready = readyTasks(remaining, completed);
  if (ready.length === 0) {
    throw new Error("The plan has a dependency cycle.");
  }
  return ready.slice(0, limit);
};

const completeWave = (
  remaining: OrchestrateTask[],
  wave: readonly OrchestrateTask[],
  completed: Set<string>,
): void => {
  for (const task of wave) {
    completed.add(task.key);
  }
  for (let index = remaining.length - 1; index >= 0; index--) {
    if (completed.has(remaining[index]?.key ?? "")) {
      remaining.splice(index, 1);
    }
  }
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
  indexTaskGraph(tasks);
  const limit = Math.max(1, Math.floor(cap));
  const remaining = [...tasks];
  const completed = new Set<string>();
  const waves: OrchestrateTask[][] = [];
  while (remaining.length > 0) {
    const wave = nextWave(remaining, completed, limit);
    waves.push([...wave]);
    completeWave(remaining, wave, completed);
  }
  return waves;
};
