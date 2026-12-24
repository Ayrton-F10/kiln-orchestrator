import { execFile } from "node:child_process";
import { DateTime, Effect } from "effect";
import type {
  OrchestrationPlan,
  PhaseKind,
  RunMeta,
  SandcastleDashboard,
} from "./dashboard/types.js";
import { describeError, OrchestrateError } from "./orchestrate/index.js";
import type { OrchestrateTaskResult } from "./orchestrate/index.js";

import type { LoggingOption } from "./kiln/adapters/run.js";

import type { DisplayService } from "./kiln/display/Display.js";

/** Build an Effect from an async thunk, tagging any failure with a label. */
export const attempt = <A>(label: string, thunk: () => Promise<A>) =>
  Effect.tryPromise({
    try: thunk,
    catch: (error) =>
      new OrchestrateError({ message: `${label}: ${describeError(error)}` }),
  });

/** The current wall-clock time as a JavaScript `Date`. */
export const nowDate: Effect.Effect<Date> = DateTime.now.pipe(
  Effect.map(DateTime.toDateUtc),
);

const launchBrowser = (command: string, args: readonly string[]): void => {
  try {
    const child = execFile(command, [...args], () => undefined);
    child.once("error", () => undefined);
  } catch {
    // No browser, or no permission to launch one: the URL is already printed.
  }
};

/** Open the dashboard URL in the host browser. A missing browser is not fatal. */
export const openBrowser = (url: string): Effect.Effect<void> =>
  Effect.sync(() => {
    if (process.platform === "win32") {
      launchBrowser("cmd", ["/c", "start", "", url]);
    } else if (process.platform === "darwin") {
      launchBrowser("open", [url]);
    } else {
      launchBrowser("xdg-open", [url]);
    }
  });

/** The plan coordinates a phase needs to name and position its run. */
export interface PhaseTask {
  readonly key: string;
  readonly title: string;
  readonly wave: number;
  readonly index: number;
}

export interface ReviewVerdict {
  readonly skipped?: true;
  readonly reviewedRevision?: string;
  readonly approved: boolean;
  /** Actionable feedback for the fixer and the final summary. */
  readonly feedback: string;
}

export interface Tracking {
  runId: string;
  bridge: LoggingOption | undefined;
}

/** Mutable state shared between the orchestration phases and its cleanup. */
export interface OrchestrationState {
  readonly results: OrchestrateTaskResult[];
  declaredPlan?: OrchestrationPlan;
  integrationError?: string;
  /** Set when a supervisor says the failure is not the work's to fix. */
  supervisionHalt?: string;
  finished: boolean;
}

const phaseLabel = (phase: PhaseKind, task?: PhaseTask): string =>
  task === undefined ? phase : `${phase}-${task.key}`;

/**
 * Register a phase as a run in the dashboard (if provided) and return a logging
 * bridge. Run IDs are stable for one orchestration, so a re-render never
 * mistakes a restarted phase for a new deliverable.
 */
export const trackPhase = (
  dashboard: SandcastleDashboard | undefined,
  params: {
    readonly orchestrationId: string;
    readonly orchestrationName: string;
    readonly phase: PhaseKind;
    readonly task?: PhaseTask;
    /** The wave an orchestration-wide phase belongs to, like the merger. */
    readonly wave?: number;
  },
): Tracking => {
  if (dashboard === undefined) {
    return { runId: "", bridge: undefined };
  }
  const { orchestrationId, orchestrationName, phase, task, wave } = params;
  const runIdFor = (): string => {
    if (task !== undefined) {
      return `${orchestrationId}:${phase}:${task.key}`;
    }
    return wave === undefined
      ? `${orchestrationId}:${phase}`
      : `${orchestrationId}:${phase}:${wave}`;
  };
  const runId = runIdFor();
  const meta: RunMeta = {
    orchestrationId,
    orchestrationName,
    phase,
    ...(task === undefined
      ? {}
      : {
          taskKey: task.key,
          taskTitle: task.title,
          wave: task.wave,
          taskIndex: task.index,
        }),
    ...(task === undefined && wave !== undefined ? { wave } : {}),
  };
  const bridge = dashboard.createLoggingBridge(
    runId,
    phaseLabel(phase, task),
    meta,
  );
  return { runId, bridge };
};

/** Mark a tracked phase as completed or failed in the dashboard. */
export const finishPhase = (params: {
  readonly dashboard: SandcastleDashboard | undefined;
  readonly runId: string;
  readonly status: "completed" | "failed";
  readonly error?: string;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const { dashboard, runId, status, error } = params;
    if (dashboard === undefined || runId === "") {
      return;
    }
    const entry = dashboard.runs.get(runId);
    if (entry?.status !== "running") {
      return;
    }
    const now = yield* nowDate;
    entry.status = status;
    entry.error = error;
    entry.finishedAt = now;
    dashboard.publish({
      type: status === "completed" ? "run_completed" : "run_failed",
      runId,
      timestamp: now,
      ...(status === "failed" ? { error: error ?? "Phase failed" } : {}),
    });
  });

/** Mark a review phase completed or failed and return its verdict. */
export const finishReview = <R>(params: {
  readonly dashboard: SandcastleDashboard | undefined;
  readonly runId: string;
  readonly effect: Effect.Effect<ReviewVerdict, OrchestrateError, R>;
}): Effect.Effect<ReviewVerdict, OrchestrateError, R> =>
  params.effect.pipe(
    Effect.tap(() =>
      finishPhase({
        dashboard: params.dashboard,
        runId: params.runId,
        status: "completed",
      }),
    ),
    Effect.tapError((error) =>
      finishPhase({
        dashboard: params.dashboard,
        runId: params.runId,
        status: "failed",
        error: describeError(error),
      }),
    ),
  );

/** Record that an orchestration finished, failed, or was aborted. */
export const finishOrchestration = (params: {
  readonly dashboard: SandcastleDashboard;
  readonly state: OrchestrationState;
  readonly orchestrationId: string;
  readonly signal: AbortSignal;
  readonly error?: string;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const { dashboard, state, orchestrationId, signal, error } = params;
    // Dashboard shutdown records interrupted phases before closing its
    // registry, including the window before a plan exists.
    if (state.finished || signal.aborted) {
      return;
    }
    state.finished = true;
    const timestamp = yield* nowDate;
    if (error !== undefined) {
      for (const phaseRun of dashboard.runs.values()) {
        if (phaseRun.meta?.orchestrationId === orchestrationId) {
          yield* finishPhase({
            dashboard,
            runId: phaseRun.runId,
            status: "failed",
            error,
          });
        }
      }
    }
    if (state.declaredPlan !== undefined) {
      state.declaredPlan.outcome = {
        status:
          error !== undefined ||
          state.results.some((result) => result.status !== "completed")
            ? "failed"
            : "completed",
        finishedAt: timestamp.toISOString(),
        detail: error,
      };
    }
    dashboard.publish({
      type: "orchestration_finished",
      runId: orchestrationId,
      timestamp,
    });
  });

/** Render the final per-deliverable summary table. */
export const printSummary = (
  display: DisplayService,
  results: readonly OrchestrateTaskResult[],
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const rows: Record<string, string> = {};
    for (const [index, result] of results.entries()) {
      const detail = result.detail === undefined ? "" : ` | ${result.detail}`;
      rows[`${index + 1}. ${result.task.key}`] =
        `${result.status} | review: ${result.review} | ${result.branch}${detail}`;
    }
    yield* display.summary("Orchestration summary", rows);
  });
