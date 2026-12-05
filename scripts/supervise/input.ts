/**
 * Mapping persisted dashboard state onto the supervisor's input.
 *
 * The offline CLI and the live orchestration feed the same core; this is the
 * offline half, where the dashboard is a JSON file rather than a running map.
 */

import type {
  SupervisionEvent,
  SupervisionInput,
  SupervisionRun,
} from "../../src/kiln/supervision/types.js";
import type {
  PersistedEvent,
  PersistedRun,
  PersistedState,
  Subject,
} from "./state.js";
import { siblingRuns } from "./state.js";

export {
  latestFailedSubject,
  loadState,
  subjectForRun,
} from "./state.js";

const workspaceOf = (run: PersistedRun): string | undefined => {
  const { workspace } = run.checkpoint ?? {};
  if (typeof workspace === "string") {
    return workspace;
  }
  if (typeof workspace === "object" && workspace !== null) {
    const path: unknown = Reflect.get(workspace, "path");
    if (typeof path === "string") {
      return path;
    }
  }
  return undefined;
};

const asEvent = (event: PersistedEvent): SupervisionEvent => {
  if (event.type === "text") {
    return {
      type: "text",
      message: event.message,
      iteration: event.iteration,
    };
  }
  if (event.type === "toolCall") {
    return {
      type: "toolCall",
      name: event.name,
      formattedArgs: event.formattedArgs,
      iteration: event.iteration,
    };
  }
  return { type: event.type, line: event.line, iteration: event.iteration };
};

const asRun = (run: PersistedRun): SupervisionRun => ({
  id: run.runId,
  label: run.label,
  phase: run.meta?.phase,
  status: run.status,
  attempt: run.iteration ?? 0,
  error: run.error,
  workspace: workspaceOf(run),
  startedAt: run.startedAt,
  events: (run.events ?? []).map((event) => asEvent(event)),
});

/** Map the persisted subject onto the supervisor's source-agnostic input. */
export const toSupervisionInput = (params: {
  readonly root: string;
  readonly state: PersistedState;
  readonly subject: Subject;
  readonly now: Date;
  readonly runModel: SupervisionInput["runModel"];
}): SupervisionInput => {
  const { root, state, subject, now, runModel } = params;
  const { run, plan, task } = subject;
  return {
    root,
    orchestration: {
      id: run.meta?.orchestrationId ?? plan?.orchestrationId,
      name: run.meta?.orchestrationName ?? plan?.name,
      issueRef: plan?.issueRef,
      outcome: plan?.outcome?.status,
    },
    run: asRun(run),
    task:
      task === undefined
        ? undefined
        : {
            key: task.key,
            title: task.title,
            body: task.body,
            branch: task.branch,
            acceptance: task.acceptance,
            dependsOn: task.dependsOn,
            blocked: task.blocked === true,
            outcome: {
              status: task.outcome?.status ?? "unknown",
              review: task.outcome?.review,
              detail: task.outcome?.detail,
            },
          },
    siblings: siblingRuns(state, subject)
      .filter((sibling) => sibling.runId !== run.runId)
      .map((sibling) => asRun(sibling)),
    now,
    runModel,
  };
};
