/**
 * Loading the dashboard's persisted state for supervision.
 *
 * The supervisor runs after the fact, from the state the orchestration left on
 * disk: the runs it registered, the plan it declared, and the logs each phase
 * wrote. That makes it usable against a run that has already stopped, which is
 * exactly when a supervisor is needed.
 *
 * The file is read through a schema rather than trusted: it is written by
 * another process, from a different code path, and a supervisor that acts on
 * malformed evidence is worse than one that refuses to start.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { SupervisionError } from "../../supervision/errors.js";

const eventSchema = z.object({
  type: z.string(),
  message: z.string().optional(),
  name: z.string().optional(),
  formattedArgs: z.string().optional(),
  line: z.string().optional(),
  iteration: z.number().optional(),
});

const metaSchema = z.object({
  orchestrationId: z.string().optional(),
  orchestrationName: z.string().optional(),
  phase: z.string().optional(),
  taskKey: z.string().optional(),
  taskTitle: z.string().optional(),
});

const checkpointSchema = z.object({
  baseRef: z.string().optional(),
  feedback: z.string().optional(),
  workspace: z.unknown().optional(),
});

const runSchema = z.object({
  runId: z.string(),
  label: z.string(),
  status: z.string(),
  iteration: z.number().optional(),
  startedAt: z.string().optional(),
  finishedAt: z.string().optional(),
  error: z.string().optional(),
  checkpoint: checkpointSchema.optional(),
  meta: metaSchema.optional(),
  events: z.array(eventSchema).optional(),
});

const outcomeSchema = z.object({
  status: z.string(),
  review: z.string().optional(),
  detail: z.string().optional(),
});

const taskSchema = z.object({
  key: z.string(),
  title: z.string(),
  body: z.string().default(""),
  branch: z.string().default(""),
  acceptance: z.array(z.string()).default([]),
  dependsOn: z.array(z.string()).default([]),
  blocked: z.boolean().optional(),
  outcome: outcomeSchema.optional(),
});

const planSchema = z.object({
  orchestrationId: z.string(),
  name: z.string(),
  issueRef: z.string().optional(),
  createdAt: z.string().optional(),
  tasks: z.array(taskSchema).default([]),
  outcome: z
    .object({
      status: z.string(),
      finishedAt: z.string().optional(),
      detail: z.string().optional(),
    })
    .optional(),
});

const stateSchema = z.object({
  runs: z.array(runSchema),
  plans: z.array(planSchema),
  activeOrchestrations: z.array(z.unknown()).optional(),
});

/** A run as the dashboard persists it. */
export type PersistedRun = z.infer<typeof runSchema>;

/** A structured agent-stream event, as persisted. */
export type PersistedEvent = z.infer<typeof eventSchema>;

/** A plan as the dashboard persists it. */
export type PersistedPlan = z.infer<typeof planSchema>;

/** A deliverable in a persisted plan. */
export type PersistedTask = z.infer<typeof taskSchema>;

/** The persisted dashboard state file's shape. */
export type PersistedState = z.infer<typeof stateSchema>;

/** The supervisor's subject: a run, its plan, and the task it belongs to. */
export interface Subject {
  readonly run: PersistedRun;
  readonly plan: PersistedPlan | undefined;
  readonly task: PersistedTask | undefined;
}

/** Read the dashboard state from `<root>/.sandcastle/dashboard-state.json`. */
export const loadState = async (root: string): Promise<PersistedState> => {
  const path = join(root, ".sandcastle", "dashboard-state.json");
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    throw new SupervisionError({
      message: `Could not read ${path}. Run an orchestration first, or pass --root.\n${
        error instanceof Error ? error.message : String(error)
      }`,
    });
  }
  const parsed = stateSchema.safeParse(JSON.parse(text));
  if (!parsed.success) {
    throw new SupervisionError({
      message: `${path} is not a dashboard state file:\n${parsed.error.issues
        .map(
          (issue) => `- ${issue.path.join(".") || "<root>"}: ${issue.message}`,
        )
        .join("\n")}`,
    });
  }
  return parsed.data;
};

const planOf = (
  state: PersistedState,
  orchestrationId: string | undefined,
): PersistedPlan | undefined =>
  orchestrationId === undefined
    ? undefined
    : state.plans.find((plan) => plan.orchestrationId === orchestrationId);

const taskOf = (
  plan: PersistedPlan | undefined,
  taskKey: string | undefined,
): PersistedTask | undefined =>
  plan === undefined || taskKey === undefined
    ? undefined
    : plan.tasks.find((task) => task.key === taskKey);

/** The subject for one run, with the plan and task it belongs to. */
export const subjectForRun = (
  state: PersistedState,
  runId: string,
): Subject => {
  const run = state.runs.find((candidate) => candidate.runId === runId);
  if (run === undefined) {
    throw new SupervisionError({
      message: `No run "${runId}" in the dashboard state.`,
    });
  }
  const plan = planOf(state, run.meta?.orchestrationId);
  return { run, plan, task: taskOf(plan, run.meta?.taskKey) };
};

const outcomeFailed = (status: string | undefined): boolean =>
  status !== undefined && status !== "completed";

const stamp = (value: string | undefined): string => value ?? "";

const lastFailedTask = (
  tasks: readonly PersistedTask[],
): PersistedTask | undefined => {
  for (let index = tasks.length - 1; index >= 0; index -= 1) {
    const task = tasks[index];
    if (task !== undefined && outcomeFailed(task.outcome?.status)) {
      return task;
    }
  }
  return undefined;
};

const latestRun = (runs: readonly PersistedRun[]): PersistedRun | undefined =>
  runs.reduce<PersistedRun | undefined>(
    (best, run) =>
      best === undefined || stamp(run.startedAt) >= stamp(best.startedAt)
        ? run
        : best,
    undefined,
  );

/**
 * The newest failed deliverable: the last plan to declare a task that did not
 * complete, and the last phase that ran for it.
 */
export const latestFailedSubject = (
  state: PersistedState,
): Subject | undefined => {
  let chosen:
    | { readonly plan: PersistedPlan; readonly task: PersistedTask }
    | undefined;
  for (const plan of state.plans) {
    const task = lastFailedTask(plan.tasks);
    if (task === undefined) {
      continue;
    }
    if (
      chosen === undefined ||
      stamp(plan.createdAt) >= stamp(chosen.plan.createdAt)
    ) {
      chosen = { plan, task };
    }
  }
  if (chosen === undefined) {
    return undefined;
  }
  const run = latestRun(
    state.runs.filter(
      (candidate) =>
        candidate.meta?.orchestrationId === chosen.plan.orchestrationId &&
        candidate.meta?.taskKey === chosen.task.key,
    ),
  );
  return run === undefined
    ? undefined
    : { run, plan: chosen.plan, task: chosen.task };
};

/** Every run that belongs to the subject's deliverable, in state order. */
export const siblingRuns = (
  state: PersistedState,
  subject: Subject,
): readonly PersistedRun[] => {
  const { orchestrationId, taskKey } = subject.run.meta ?? {};
  if (orchestrationId === undefined || taskKey === undefined) {
    return [subject.run];
  }
  return state.runs.filter(
    (run) =>
      run.meta?.orchestrationId === orchestrationId &&
      run.meta?.taskKey === taskKey,
  );
};
