import { Effect } from "effect";
import { createIssueTracker } from "./dashboard/issue-tracker.js";
import type { Issue, OrchestrationPlan } from "./dashboard/types.js";
import type { OrchestrateTask } from "./orchestrate/index.js";

export const fetchIssue = (
  cwd: string,
  issueRef: string,
): Effect.Effect<Issue | undefined> =>
  Effect.promise(() =>
    createIssueTracker(cwd)
      .then((tracker) => tracker.fetchIssue(issueRef))
      .catch(() => undefined),
  );

export const indexPlan = (
  tasks: readonly OrchestrateTask[],
  waves: readonly (readonly OrchestrateTask[])[],
): {
  taskIndexByKey: ReadonlyMap<string, number>;
  waveByKey: ReadonlyMap<string, number>;
} => {
  const taskIndexByKey = new Map(
    tasks.map((task, index) => [task.key, index + 1]),
  );
  const waveByKey = new Map<string, number>();
  for (const [index, wave] of waves.entries()) {
    for (const task of wave) {
      waveByKey.set(task.key, index + 1);
    }
  }
  return { taskIndexByKey, waveByKey };
};

export const buildDeclaredPlan = (params: {
  readonly tasks: readonly OrchestrateTask[];
  readonly orchestrationId: string;
  readonly orchestrationName: string;
  readonly issueRef: string | undefined;
  readonly issue: Issue | undefined;
  readonly directTask: OrchestrateTask | undefined;
  readonly waveByKey: ReadonlyMap<string, number>;
  readonly createdAt: string;
}): OrchestrationPlan => {
  const {
    tasks,
    orchestrationId,
    orchestrationName,
    issueRef,
    issue,
    directTask,
    waveByKey,
    createdAt,
  } = params;
  return {
    orchestrationId,
    name: orchestrationName,
    ...(issueRef === undefined ? {} : { issueRef }),
    ...(issue === undefined ? {} : { issue }),
    createdAt,
    globalPhases: directTask === undefined ? ["planner", "merger"] : ["merger"],
    taskPhases: ["implementer", "reviewer"],
    tasks: tasks.map((task, index) => ({
      key: task.key,
      title: task.title,
      body: task.body,
      branch: task.branch,
      acceptance: task.acceptance,
      dependsOn: task.dependsOn,
      index: index + 1,
      wave: waveByKey.get(task.key) ?? 1,
    })),
  };
};
