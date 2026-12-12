/**
 * Run statuses and timings for an orchestration group.
 *
 * Kept apart from the group builder so the status rules stay in one small
 * module, and the builder stays under the lint ratchet's file-length bound.
 */

import type { DashboardRun, RunStatus } from "./types.js";

/**
 * Aggregate precedence: a failure anywhere wins, then something still running,
 * then work that has not started, and only then a finished orchestration.
 */
const STATUS_RANK: Record<RunStatus, number> = {
  failed: 0,
  running: 1,
  aborted: 2,
  queued: 3,
  completed: 4,
};

export const aggregate = (statuses: readonly RunStatus[]): RunStatus => {
  if (statuses.length === 0) {
    return "queued";
  }
  return statuses.reduce<RunStatus>(
    (best, status) => (STATUS_RANK[status] < STATUS_RANK[best] ? status : best),
    "completed",
  );
};

export const isTerminal = (status: RunStatus): boolean =>
  status === "completed" || status === "failed" || status === "aborted";

export const doneAt = (runs: readonly DashboardRun[]): Date | undefined => {
  const times = runs
    .map((run) => run.finishedAt)
    .filter((value): value is string => value !== undefined)
    .map((value) => new Date(value).getTime());
  return times.length === 0 ? undefined : new Date(Math.max(...times));
};

export const earliestStart = (
  runs: readonly DashboardRun[],
): string | undefined => {
  let earliest: string | undefined;
  for (const run of runs) {
    if (earliest === undefined || run.startedAt < earliest) {
      earliest = run.startedAt;
    }
  }
  return earliest;
};

export const byWaveThenIndex = (
  left: { readonly wave: number; readonly index: number },
  right: { readonly wave: number; readonly index: number },
): number =>
  left.wave === right.wave ? left.index - right.index : left.wave - right.wave;
