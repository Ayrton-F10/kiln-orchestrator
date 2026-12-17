/* oxlint-disable eslint/max-lines-per-function */
import { randomUUID } from "node:crypto";
import type { RunOptions, RunResult } from "../kiln/adapters/run.js";

import { makeRun, now } from "./run-factory.js";
import type { DashboardRegistry } from "./registry-types.js";
import type { DashboardRun } from "./types.js";
import { createIssueTracker } from "./issue-tracker.js";
import type { JjCommandRunnerOption } from "../kiln/jj/service.js";

interface TrackContext {
  readonly registry: DashboardRegistry;
  readonly entry: DashboardRun;
  readonly options: RunOptions;
  readonly defaultJjCommandRunner?: JjCommandRunnerOption;
  readonly updateJj: (entry: DashboardRun) => Promise<void>;
  readonly forkJjUpdate: (entry: DashboardRun) => void;
  readonly refreshGraph: () => Promise<void>;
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
      if ((entry.vcs ?? "git") === "jj") {
        ctx.forkJjUpdate(entry);
      }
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
  const bridge = registry.createStandaloneBridge(entry.runId, entry.label);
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
  } else if ((entry.vcs ?? "git") === "git" && result.commits.length > 0) {
    entry.latestChanges = result.commits.map((commit) => ({
      changeId: commit.sha,
      commitId: commit.sha,
      description: "",
      empty: false,
      conflict: false,
      diffStat: "",
    }));
    registry.publish({
      type: "jj_updated",
      runId: entry.runId,
      workspaceName: entry.workspaceName,
      changes: entry.latestChanges,
      timestamp: now(),
    });
  }
  let update: Promise<void>;
  if (result.changes !== undefined && result.changes.length > 0) {
    update = Promise.resolve();
  } else if ((entry.vcs ?? "git") === "jj") {
    update = ctx.updateJj(entry);
  } else {
    update = Promise.resolve();
  }
  return update
    .then(() => ctx.refreshGraph())
    .then(() => {
      const finishedAt = now();
      entry.status = "completed";
      entry.finishedAt = finishedAt;
      registry.publish({
        type: "run_completed",
        runId: entry.runId,
        workspaceName: entry.workspaceName,
        timestamp: finishedAt,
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
  const finishedAt = now();
  entry.status = entry.abortController.signal.aborted ? "aborted" : "failed";
  entry.finishedAt = finishedAt;
  registry.publish({
    type: "run_failed",
    runId: entry.runId,
    workspaceName: entry.workspaceName,
    error: String(error),
    timestamp: finishedAt,
  });
  throw error;
};

export const createTracker =
  (request: {
    readonly registry: DashboardRegistry;
    readonly runTask: (options: RunOptions) => Promise<RunResult>;
    readonly updateJj: (entry: DashboardRun) => Promise<void>;
    readonly forkJjUpdate: (entry: DashboardRun) => void;
    readonly refreshGraph: () => Promise<void>;
    readonly defaultJjCommandRunner?: JjCommandRunnerOption;
  }): ((options: RunOptions, label?: string) => Promise<RunResult>) =>
  (options, label = options.name ?? "Agent") => {
    const {
      registry,
      runTask,
      updateJj,
      forkJjUpdate,
      refreshGraph,
      defaultJjCommandRunner,
    } = request;
    const entry = makeRun(randomUUID(), label, {
      vcs: options.vcs ?? "git",
    });
    if (options.issueRef !== undefined) {
      const { issueRef } = options;
      entry.issueRef = issueRef;
      void createIssueTracker(options.cwd ?? process.cwd())
        .then((tracker) => tracker.fetchIssue(issueRef))
        .then((issue) => {
          entry.issue = issue;
          return issue;
        })
        .catch(() => {
          // Issue resolution is best-effort.
        });
    }
    beginRun(entry, options, registry);
    const ctx: TrackContext = {
      registry,
      entry,
      options,
      defaultJjCommandRunner,
      updateJj,
      forkJjUpdate,
      refreshGraph,
    };
    return runTask(trackedOptions(ctx))
      .then((result) => finishRun(ctx, result))
      .catch((error: unknown) => failRun(entry, registry, error));
  };
