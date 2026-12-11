/**
 * Loading the job behind a run's orchestration. The run detail keeps the state
 * and renders it; this module owns the request, its abort and its races.
 */

import type { DashboardRun, JobView } from "../types.js";

/** The job panel's styles, kept beside its loader so the run detail stays small. */
export const JOB_STYLES = `
  .job { margin: 18px 20px; }
  .job h3 { font-size: 15px; margin: 0 0 10px; }
  .job h4 { color: var(--fg-muted); font-size: 12px; margin: 14px 0 6px; }
  .job code { font: 12px var(--mono); }
  .job table { width: 100%; border-collapse: collapse; font-size: 12px; }
  .job th, .job td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--border, var(--bg)); vertical-align: top; }
  .job th { color: var(--fg-muted); font-weight: 500; }
  .job td { overflow-wrap: anywhere; }
  .job-note, .job-error { color: var(--fg-muted); font-size: 12px; margin: 0; }
  .job-error { color: var(--danger); }
`;

/** Load one job by the orchestration id the run carries. */
export type JobLoader = (
  orchestrationId: string,
  signal: AbortSignal,
) => Promise<JobView | undefined>;

/** What the run detail knows about the selected run's job. */
export interface JobState {
  view: JobView | undefined;
  loading: boolean;
  error: string | undefined;
  abort: AbortController | undefined;
  forId: string | undefined;
}

export const initialJobState = (): JobState => ({
  view: undefined,
  loading: false,
  error: undefined,
  abort: undefined,
  forId: undefined,
});

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Start loading the job for `run`. A stale response is ignored: the abort
 * controller identifies the request that is still current.
 */
export const loadJob = (input: {
  readonly state: JobState;
  readonly run: DashboardRun | null;
  readonly loader: JobLoader | undefined;
  readonly force: boolean;
  readonly onUpdate: () => void;
}): void => {
  const { state, run, loader, force, onUpdate } = input;
  const id = run?.meta?.orchestrationId;
  if (!force && id === state.forId) {
    return;
  }
  state.forId = id;
  state.abort?.abort();
  state.abort = undefined;
  state.view = undefined;
  state.error = undefined;
  state.loading = id !== undefined && loader !== undefined;
  if (id === undefined || loader === undefined) {
    return;
  }
  const controller = new AbortController();
  state.abort = controller;
  loader(id, controller.signal)
    .then((view) => {
      if (state.abort !== controller) {
        return undefined;
      }
      state.view = view;
      state.loading = false;
      onUpdate();
      return undefined;
    })
    .catch((error: unknown) => {
      if (state.abort !== controller) {
        return;
      }
      state.loading = false;
      state.error = messageOf(error);
      onUpdate();
    });
};
