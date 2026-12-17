import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer, ManagedRuntime, Ref } from "effect";
import { SilentDisplay } from "../kiln/display/Display.js";
import type { DisplayEntry } from "../kiln/display/DisplayService.js";
import { canonicalIssueRef } from "../kiln/adapters/issueReferences.js";

import { orchestratePrompt, orchestrateRepo } from "../OrchestrateService.js";
import type { OrchestrateRepoOptions } from "../OrchestrateService.js";
import type { DashboardLaunch, DashboardRegistry } from "./registry-types.js";
import { now } from "./run-factory.js";
import type { DashboardRun, SandcastleDashboard } from "./types.js";

const orchestrationRunning = new Set<string>();

/** Whether an orchestration already holds this workspace. */
export const isOrchestrationRunning = (cwd: string): boolean =>
  orchestrationRunning.has(cwd);

const launchName = (name: string | undefined): string => {
  const trimmed = name?.trim();
  return trimmed === undefined || trimmed === "" ? "orchestration" : trimmed;
};

/** Register a failed planner run when an orchestration dies before it can track
 *  its own phases, so the dashboard shows the failure instead of staying silent. */
const recordLaunchFailure = (input: {
  readonly dashboard: SandcastleDashboard;
  readonly orchestrationId: string;
  readonly orchestrationName: string;
  readonly issueRef: string | undefined;
  readonly error: unknown;
}): void => {
  const { dashboard, orchestrationId, orchestrationName, issueRef } = input;
  const runId = `${orchestrationId}:planner`;
  const message =
    input.error instanceof Error ? input.error.message : String(input.error);
  try {
    dashboard.createLoggingBridge(runId, "planner", {
      orchestrationId,
      orchestrationName,
      phase: "planner",
    });
    const entry = dashboard.runs.get(runId);
    if (entry === undefined) {
      return;
    }
    if (issueRef !== undefined) {
      entry.issueRef = issueRef;
    }
    entry.status = "failed";
    entry.error = message;
    entry.finishedAt = now();
    dashboard.publish({
      type: "run_failed",
      runId,
      error: message,
      timestamp: entry.finishedAt,
    });
  } catch {
    // Best-effort: the console log still carries the failure.
  }
};

const launchDashboard = (
  dashboard: SandcastleDashboard,
  registry: DashboardRegistry,
): SandcastleDashboard => ({
  ...dashboard,
  runs: registry.runs,
  plans: registry.plans,
  createLoggingBridge: registry.createLoggingBridge,
  createStandaloneBridge: registry.createStandaloneBridge,
  declarePlan: registry.declarePlan,
  blockTask: registry.blockTask,
  publish: registry.publish,
});

const launchFailureHandler =
  (input: {
    readonly dashboard: SandcastleDashboard;
    readonly registry: DashboardRegistry;
    readonly orchestrationId: string;
    readonly launch: DashboardLaunch;
    readonly retryRun: DashboardRun | undefined;
    readonly aborted: () => boolean;
  }): ((error: unknown) => void) =>
  (error) => {
    if (input.aborted()) {
      return;
    }
    if (input.retryRun === undefined) {
      if (!input.registry.plans.has(input.orchestrationId)) {
        recordLaunchFailure({
          dashboard: input.dashboard,
          orchestrationId: input.orchestrationId,
          orchestrationName: launchName(input.launch.name),
          issueRef:
            input.launch.flags.issue === undefined
              ? undefined
              : canonicalIssueRef(input.launch.flags.issue),
          error,
        });
      }
      return;
    }
    const entry =
      input.registry.runs.get(input.retryRun.runId) ?? input.retryRun;
    const finishedAt = now();
    entry.status = "failed";
    entry.error = error instanceof Error ? error.message : String(error);
    entry.finishedAt = finishedAt;
    input.registry.publish({
      type: "run_failed",
      runId: entry.runId,
      error: entry.error,
      timestamp: finishedAt,
    });
  };

const settleLaunch =
  (input: {
    readonly cwd: string;
    readonly orchestrationId: string;
    readonly registry: DashboardRegistry;
    readonly cancellation: { delete: (key: string) => boolean };
  }): (() => void) =>
  () => {
    orchestrationRunning.delete(input.cwd);
    input.cancellation.delete(input.cwd);
    if (
      input.registry.activeOrchestrations.has(input.orchestrationId) &&
      !input.registry.shutdownSignal.aborted
    ) {
      input.registry.publish({
        type: "orchestration_finished",
        runId: input.orchestrationId,
        timestamp: now(),
      });
    }
    input.registry.flush();
  };

interface BeginLaunchInput {
  readonly cwd: string;
  readonly registry: DashboardRegistry;
  readonly dashboard: SandcastleDashboard;
  readonly orchestrationId: string;
  readonly launch: DashboardLaunch;
  readonly prompt?: string;
  readonly retryRun?: DashboardRun;
  readonly controller: AbortController;
  readonly cancellation: Map<
    string,
    { id: string; controller: AbortController }
  >;
  readonly running: Set<Promise<void>>;
}

/** Register and start one orchestration, tracking its lifecycle in the registry. */
export const beginLaunch = (input: BeginLaunchInput): void => {
  orchestrationRunning.add(input.cwd);
  const dashboard = launchDashboard(input.dashboard, input.registry);
  const options = {
    cwd: input.cwd,
    dashboard,
    orchestrationId: input.orchestrationId,
    signal: AbortSignal.any([
      input.registry.shutdownSignal,
      input.controller.signal,
    ]),
    ...input.launch,
  };
  input.registry.launches.set(input.orchestrationId, input.launch);
  input.registry.publish({
    type: "orchestration_started",
    runId: input.orchestrationId,
    timestamp: now(),
  });
  const running = startOrchestration({
    options,
    ...(input.prompt === undefined ? {} : { prompt: input.prompt }),
    ...(input.retryRun === undefined ? {} : { retryRun: input.retryRun }),
    onFailure: launchFailureHandler({
      dashboard,
      registry: input.registry,
      orchestrationId: input.orchestrationId,
      launch: input.launch,
      retryRun: input.retryRun,
      aborted: () => options.signal.aborted,
    }),
    onSettled: settleLaunch({
      cwd: input.cwd,
      orchestrationId: input.orchestrationId,
      registry: input.registry,
      cancellation: input.cancellation,
    }),
  });
  input.running.add(running);
  void running
    .catch(() => undefined)
    .finally(() => {
      input.running.delete(running);
    });
};

/** Run one orchestration on a runtime that provides its display and files. */
export const startOrchestration = (input: {
  readonly options: OrchestrateRepoOptions;
  readonly prompt?: string;
  readonly retryRun?: DashboardRun;
  readonly onFailure: (error: unknown) => void;
  readonly onSettled: () => void;
}): Promise<void> => {
  const displayRef = Ref.unsafeMake<readonly DisplayEntry[]>([]);
  const { options, prompt, retryRun } = input;
  const execution =
    prompt === undefined
      ? orchestrateRepo({ ...options, retryRun })
      : orchestratePrompt({ ...options, prompt });
  const runtime = ManagedRuntime.make(
    Layer.merge(SilentDisplay.layer(displayRef), NodeFileSystem.layer),
  );
  const program = execution.pipe(
    Effect.catchAll((error) =>
      Effect.logError("Orchestration failed", error).pipe(
        Effect.zipRight(
          Effect.sync(() => {
            input.onFailure(error);
          }),
        ),
      ),
    ),
    Effect.ensuring(
      Effect.sync(() => {
        input.onSettled();
      }),
    ),
  );
  return runtime.runPromise(program).finally(() => {
    void runtime.dispose();
  });
};
