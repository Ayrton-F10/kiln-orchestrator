/**
 * Fold one dashboard event into the mutable run it names. Shared by the server
 * ingest path and the remote client's local mirror so both apply an event the
 * same way.
 */

import type { DashboardEvent, DashboardRun } from "./types.js";

const applyAgent = (
  run: DashboardRun,
  event: Extract<DashboardEvent, { readonly type: "agent" }>,
): void => {
  run.events.push(event.event);
  if (run.events.length > 2000) {
    run.events.shift();
  }
  run.iteration = event.event.iteration;
  run.workspaceName = event.workspaceName ?? run.workspaceName;
};

const applyChanges = (
  run: DashboardRun,
  event: Exclude<DashboardEvent, { readonly type: "agent" }>,
): void => {
  if (event.iteration !== undefined) {
    run.iteration = event.iteration;
  }
  run.workspaceName = event.workspaceName ?? run.workspaceName;
  if (event.changes !== undefined) {
    run.latestChanges = [...event.changes];
  }
};

const finishRun = (
  run: DashboardRun,
  status: "completed" | "failed" | "aborted",
  event: Exclude<DashboardEvent, { readonly type: "agent" }>,
): void => {
  run.status = status;
  run.finishedAt = event.timestamp;
  if (event.type === "run_failed") {
    run.error = event.error;
  }
};

/** Apply the lifecycle part of an event to a run record. */
export const applyEventToRun = (
  run: DashboardRun,
  event: DashboardEvent,
): void => {
  if (event.type === "agent") {
    applyAgent(run, event);
    return;
  }
  if (event.type === "run_completed") {
    finishRun(run, "completed", event);
    return;
  }
  if (event.type === "run_failed") {
    finishRun(run, "failed", event);
    return;
  }
  if (event.type === "run_aborted") {
    finishRun(run, "aborted", event);
    return;
  }
  if (
    event.type === "iteration_started" ||
    event.type === "iteration_completed" ||
    event.type === "jj_updated"
  ) {
    applyChanges(run, event);
  }
};
