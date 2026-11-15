import { randomUUID } from "node:crypto";
import type { RunOptions, RunResult } from "../run.js";
import type { JjCommandRunnerOption } from "../JjWorkspaceManager.js";
import { makeRun, now } from "./registry.js";
import type { DashboardRegistry } from "./registry.js";
import type { DashboardRun } from "./types.js";

interface TrackContext {
  readonly registry: DashboardRegistry;
  readonly entry: DashboardRun;
  readonly options: RunOptions;
  readonly defaultJjCommandRunner?: JjCommandRunnerOption;
  readonly updateJj: (entry: DashboardRun) => Promise<void>;
  readonly forkJjUpdate: (entry: DashboardRun) => void;
}

const onIteration = (
  ctx: TrackContext,
  event: Parameters<NonNullable<RunOptions["onIterationEvent"]>>[0],
): void => {
  const { entry, registry, options } = ctx;
  entry.iteration = event.iteration;
  entry.workspaceName = event.workspaceName ?? entry.workspaceName;
  if (event.changes !== undefined) {
    entry.latestChanges = [...event.changes];
  }
  registry.publish({
    type: event.type,
    runId: entry.runId,
    workspaceName: entry.workspaceName,
    iteration: event.iteration,
    timestamp: now(),
    changes: event.changes,
  });
  if (event.type === "iteration_completed") {
    if (event.changes === undefined) {
      ctx.forkJjUpdate(entry);
    } else {
      registry.publish({
        type: "jj_updated",
        runId: entry.runId,
        workspaceName: entry.workspaceName,
        changes: event.changes,
        timestamp: now(),
      });
    }
  }
  options.onIterationEvent?.(event);
};

const trackedOptions = (ctx: TrackContext): RunOptions => {
  const { registry, entry, options } = ctx;
  const bridge = registry.createLoggingBridge(entry.runId, entry.label);
  const originalStream =
    options.logging?.type === "file"
      ? options.logging.onAgentStreamEvent
      : undefined;
  return {
    ...options,
    jjCommandRunner: options.jjCommandRunner ?? ctx.defaultJjCommandRunner,
    signal: entry.abortController.signal,
    onWorkspaceCreated: (workspaceName) => {
      entry.workspaceName = workspaceName;
      registry.publish({
        type: "jj_updated",
        runId: entry.runId,
        workspaceName,
        timestamp: now(),
      });
      options.onWorkspaceCreated?.(workspaceName);
    },
    logging: {
      ...bridge,
      onAgentStreamEvent: (event) => {
        bridge.onAgentStreamEvent?.(event);
        originalStream?.(event);
      },
    },
    onIterationEvent: (event) => {
      onIteration(ctx, event);
    },
  };
};

const finishRun = (
  ctx: TrackContext,
  result: RunResult,
): Promise<RunResult> => {
  const { entry, registry } = ctx;
  entry.workspaceName = result.workspaceName;
  if (result.changes !== undefined && result.changes.length > 0) {
    entry.latestChanges = [...result.changes];
    registry.publish({
      type: "jj_updated",
      runId: entry.runId,
      workspaceName: entry.workspaceName,
      changes: entry.latestChanges,
      timestamp: now(),
    });
  }
  const update =
    result.changes !== undefined && result.changes.length > 0
      ? Promise.resolve()
      : ctx.updateJj(entry);
  return update.then(() => {
    entry.status = "completed";
    registry.publish({
      type: "run_completed",
      runId: entry.runId,
      workspaceName: entry.workspaceName,
      timestamp: now(),
    });
    return result;
  });
};

const beginRun = (
  entry: DashboardRun,
  options: RunOptions,
  registry: DashboardRegistry,
): void => {
  registry.runs.set(entry.runId, entry);
  options.signal?.addEventListener(
    "abort",
    () => {
      entry.abortController.abort(options.signal?.reason);
    },
    { once: true },
  );
  registry.publish({
    type: "run_started",
    runId: entry.runId,
    timestamp: entry.startedAt,
  });
};

const failRun = (
  entry: DashboardRun,
  registry: DashboardRegistry,
  error: unknown,
): never => {
  entry.status = entry.abortController.signal.aborted ? "aborted" : "failed";
  registry.publish({
    type: "run_failed",
    runId: entry.runId,
    workspaceName: entry.workspaceName,
    error: String(error),
    timestamp: now(),
  });
  throw error;
};

export const createTracker =
  (request: {
    readonly registry: DashboardRegistry;
    readonly runTask: (options: RunOptions) => Promise<RunResult>;
    readonly updateJj: (entry: DashboardRun) => Promise<void>;
    readonly forkJjUpdate: (entry: DashboardRun) => void;
    readonly defaultJjCommandRunner?: JjCommandRunnerOption;
  }): ((options: RunOptions, label?: string) => Promise<RunResult>) =>
  (options, label = options.name ?? "Agent") => {
    const {
      registry,
      runTask,
      updateJj,
      forkJjUpdate,
      defaultJjCommandRunner,
    } = request;
    const entry = makeRun(randomUUID(), label);
    beginRun(entry, options, registry);
    const ctx: TrackContext = {
      registry,
      entry,
      options,
      defaultJjCommandRunner,
      updateJj,
      forkJjUpdate,
    };
    return runTask(trackedOptions(ctx))
      .then((result) => finishRun(ctx, result))
      .catch((error: unknown) => failRun(entry, registry, error));
  };
