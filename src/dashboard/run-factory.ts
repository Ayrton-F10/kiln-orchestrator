import { DateTime } from "effect";
import type { DashboardRun, RunMeta } from "./types.js";

/** The current host time as a `Date`. */
export const now = (): Date => DateTime.toDate(DateTime.unsafeNow());

/** Build a mutable dashboard run record. */
export const makeRun = (
  runId: string,
  label: string,
  options: {
    abortController?: AbortController;
    workspaceName?: string;
    vcs?: "git" | "jj";
    meta?: RunMeta;
  } = {},
): DashboardRun => ({
  runId,
  label,
  workspaceName: options.workspaceName,
  vcs: options.vcs,
  meta: options.meta,
  status: "running",
  iteration: 0,
  startedAt: now(),
  abortController: options.abortController ?? new AbortController(),
  latestChanges: [],
  events: [],
});
