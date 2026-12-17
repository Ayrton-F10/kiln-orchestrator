/**
 * Mapping the live dashboard onto the supervisor's input.
 *
 * Kept away from the adapter so the orchestration module only has to say
 * "supervise this failure" and not how a run becomes evidence.
 */

import type { AgentStreamEvent } from "../adapters/run.js";

import type {
  DashboardRun,
  SandcastleDashboard,
} from "../../dashboard/types.js";
import type {
  SupervisionEvent,
  SupervisionRun,
} from "@f10-io/kiln-supervision";

const workspaceOf = (run: DashboardRun): string | undefined => {
  const { workspace } = run.checkpoint ?? {};
  if (workspace === undefined) {
    return undefined;
  }
  const path: unknown = Reflect.get(workspace, "path");
  return typeof path === "string" ? path : undefined;
};

const toEvent = (event: AgentStreamEvent): SupervisionEvent => {
  switch (event.type) {
    case "text": {
      return {
        type: "text",
        message: event.message,
        iteration: event.iteration,
      };
    }
    case "toolCall": {
      return {
        type: "toolCall",
        name: event.name,
        formattedArgs: event.formattedArgs,
        iteration: event.iteration,
      };
    }
    case "raw": {
      return { type: "raw", line: event.line, iteration: event.iteration };
    }
  }
};

/** The supervisor's view of one phase run. */
export const toRun = (run: DashboardRun): SupervisionRun => ({
  id: run.runId,
  label: run.label,
  phase: run.meta?.phase,
  status: run.status,
  attempt: run.iteration,
  error: run.error,
  workspace: workspaceOf(run),
  startedAt: run.startedAt.toISOString(),
  events: run.events.map(toEvent),
});

/** The runs that belong to one deliverable, oldest or newest as the map holds them. */
export const runsFor = (
  dashboard: SandcastleDashboard,
  orchestrationId: string,
  taskKey: string,
): readonly DashboardRun[] =>
  [...dashboard.runs.values()].filter(
    (run) =>
      run.meta?.orchestrationId === orchestrationId &&
      run.meta?.taskKey === taskKey,
  );

/** The last phase that ran for a deliverable. */
export const latest = (
  runs: readonly DashboardRun[],
): DashboardRun | undefined =>
  runs.reduce<DashboardRun | undefined>(
    (best, run) =>
      best === undefined || run.startedAt >= best.startedAt ? run : best,
    undefined,
  );
