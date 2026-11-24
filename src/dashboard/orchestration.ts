import { readOrchestrateConfigFile } from "../orchestrate/config.js";
/* oxlint-disable eslint/max-lines-per-function */
import { Service } from "@deepseek-ai/cordis";
import type { Context } from "@deepseek-ai/cordis";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer, Ref } from "effect";
import { SilentDisplay } from "../Display.js";
import type { DisplayEntry } from "../DisplayService.js";
import { orchestratePrompt, orchestrateRepo } from "../OrchestrateService.js";
import type { OrchestrateFlags } from "../orchestrate/index.js";
import { prAgentDoctor } from "../orchestrate/pr-agent.js";
import { canRerun } from "./state.js";
import { abortOrchestration } from "./orchestration-recovery.js";
import type { DashboardLaunch } from "./registry.js";
import type { DashboardRun, SandcastleDashboard } from "./types.js";

type ActionResult = {
  readonly status: number;
  readonly body:
    | { readonly ok: true }
    | { readonly error: string; readonly detail?: string };
};

const failure = (status: number, error: string): ActionResult => ({
  status,
  body: { error },
});

const orchestrationRunning = new Set<string>();

/** Register a failed planner run when an orchestration dies before it can track
 *  its own phases, so the dashboard shows the failure instead of staying silent. */
const recordLaunchFailure = (
  dashboard: SandcastleDashboard,
  orchestrationId: string,
  orchestrationName: string,
  error: unknown,
): void => {
  const runId = `${orchestrationId}:planner`;
  const message = error instanceof Error ? error.message : String(error);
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
    entry.status = "failed";
    entry.error = message;
    entry.finishedAt = new Date();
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

/** Preflight results are expensive; refresh at most once a minute. */
const REVIEW_AGENT_CACHE_MS = 60_000;
type ReviewAgentStatus = Awaited<ReturnType<typeof prAgentDoctor>>;

let reviewAgentCache:
  | {
      readonly at: number;
      readonly cwd: string;
      readonly result: ReviewAgentStatus;
    }
  | undefined;

export const getReviewAgentStatus = (
  cwd?: string,
): Promise<ReviewAgentStatus> => {
  const key = cwd ?? process.cwd();
  if (
    reviewAgentCache !== undefined &&
    reviewAgentCache.cwd === key &&
    Date.now() - reviewAgentCache.at < REVIEW_AGENT_CACHE_MS
  ) {
    return Promise.resolve(reviewAgentCache.result);
  }
  return prAgentDoctor({ cwd: key }).then((result) => {
    reviewAgentCache = { at: Date.now(), cwd: key, result };
    return result;
  });
};

export const checkReviewEngine = (
  cwd: string,
  reviewAgent?: OrchestrateFlags["reviewAgent"],
) =>
  Effect.gen(function* () {
    if (reviewAgent === undefined) {
      const config = yield* readOrchestrateConfigFile(cwd).pipe(
        Effect.provide(NodeFileSystem.layer),
        Effect.either,
      );
      if (config._tag === "Left") return { error: config.left.message };
      reviewAgent = config.right?.reviewAgent;
    }
    if ((reviewAgent ?? "pr-agent") !== "pr-agent") return undefined;
    const status = yield* Effect.promise(() => getReviewAgentStatus(cwd));
    return status.available
      ? undefined
      : {
          error: "PR-Agent is not available",
          detail: status.output,
        };
  });

declare module "@deepseek-ai/cordis" {
  interface Context {
    kilnOrchestration: DashboardOrchestration;
  }
}

export class DashboardOrchestration extends Service {
  static readonly inject = ["kilnDashboard"];
  private readonly running = new Set<Promise<void>>();
  private readonly cancellation = new Map<
    string,
    { id: string; controller: AbortController }
  >();

  constructor(ctx: Context, dashboard: () => SandcastleDashboard) {
    super(ctx, "kilnOrchestration");
    this.dashboard = dashboard;
    ctx.effect(() => async () => {
      await this.ctx.kilnDashboard.close();
      await Promise.allSettled(this.running);
    });
  }

  private readonly dashboard: () => SandcastleDashboard;

  isRunning(cwd: string): boolean {
    return orchestrationRunning.has(cwd);
  }

  launch(
    cwd: string,
    request: {
      orchestrationId: string;
      launch: DashboardLaunch;
      prompt?: string;
      retryRun?: DashboardRun;
    },
  ): ActionResult {
    const { orchestrationId, launch, prompt, retryRun } = request;
    const workspace = this.ctx.kilnDashboard.getWorkspace(cwd);
    if (workspace === undefined) return failure(404, "Workspace not found");
    const { registry } = workspace;
    if (registry.shutdownSignal.aborted) {
      return failure(503, "Dashboard is closing.");
    }
    if (orchestrationRunning.has(cwd)) {
      return failure(409, `An orchestration is already running in ${cwd}`);
    }
    orchestrationRunning.add(cwd);
    const controller = new AbortController();
    this.cancellation.set(cwd, { id: orchestrationId, controller });
    const dashboard = {
      ...this.dashboard(),
      runs: registry.runs,
      plans: registry.plans,
      createLoggingBridge: registry.createLoggingBridge,
      createStandaloneBridge: registry.createStandaloneBridge,
      declarePlan: registry.declarePlan,
      blockTask: registry.blockTask,
      publish: registry.publish,
    };
    const options = {
      cwd,
      dashboard,
      orchestrationId,
      signal: AbortSignal.any([registry.shutdownSignal, controller.signal]),
      ...launch,
    };
    registry.launches.set(orchestrationId, launch);
    registry.publish({
      type: "orchestration_started",
      runId: orchestrationId,
      timestamp: new Date(),
    });

    const handleFailure = (error: unknown): void => {
      if (options.signal.aborted) {
        return;
      }
      console.error("Orchestration failed:", error);
      if (retryRun === undefined) {
        if (registry.plans.has(orchestrationId)) return;
        recordLaunchFailure(
          dashboard,
          orchestrationId,
          launch.name?.trim() || "orchestration",
          error,
        );
      } else {
        const entry = registry.runs.get(retryRun.runId) ?? retryRun;
        entry.status = "failed";
        entry.error = error instanceof Error ? error.message : String(error);
        entry.finishedAt = new Date();
        registry.publish({
          type: "run_failed",
          runId: entry.runId,
          error: entry.error,
          timestamp: entry.finishedAt,
        });
      }
    };
    const running = Effect.runPromise(
      Effect.gen(function* () {
        const displayRef = yield* Ref.make<readonly DisplayEntry[]>([]);
        const execution =
          prompt === undefined
            ? orchestrateRepo({ ...options, retryRun })
            : orchestratePrompt({ ...options, prompt });
        yield* execution.pipe(
          Effect.provide(
            Layer.merge(SilentDisplay.layer(displayRef), NodeFileSystem.layer),
          ),
          Effect.catchAll((error) => Effect.sync(() => handleFailure(error))),
        );
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            orchestrationRunning.delete(cwd);
            this.cancellation.delete(cwd);
            if (
              registry.activeOrchestrations.has(orchestrationId) &&
              !registry.shutdownSignal.aborted
            ) {
              registry.publish({
                type: "orchestration_finished",
                runId: orchestrationId,
                timestamp: new Date(),
              });
            }
            registry.flush();
          }),
        ),
      ),
    );
    this.running.add(running);
    void running
      .catch(handleFailure)
      .finally(() => this.running.delete(running));
    return { status: 202, body: { ok: true } };
  }

  rerun(cwd: string, runId: string): Effect.Effect<ActionResult> {
    return Effect.gen(this, function* () {
      const workspace = this.ctx.kilnDashboard.getWorkspace(cwd);
      const registry = workspace?.registry;
      const run = registry?.runs.get(runId);
      if (registry === undefined || run === undefined)
        return failure(404, "Run not found");
      if (!canRerun(registry, run) || run.meta === undefined) {
        return failure(409, "This step has no resumable failure.");
      }
      const orchestrationId = run.meta.orchestrationId;
      const launch = registry.launches.get(orchestrationId)!;
      const reviewStatus = yield* checkReviewEngine(
        cwd,
        launch.flags.reviewAgent,
      );
      if (reviewStatus !== undefined)
        return { status: 400, body: reviewStatus };
      if (registry.runs.get(run.runId) !== run || !canRerun(registry, run)) {
        return failure(409, "This step has already changed.");
      }
      return this.launch(cwd, { orchestrationId, launch, retryRun: run });
    });
  }

  abort(cwd: string, runId: string): ActionResult {
    const registry = this.ctx.kilnDashboard.getWorkspace(cwd)?.registry;
    const run = registry?.runs.get(runId);
    if (registry === undefined || run === undefined)
      return failure(404, "Run not found");
    if (run.status !== "running")
      return failure(409, "This run is no longer active.");
    const detail = "Aborted from dashboard";
    if (run.meta === undefined) {
      run.abortController.abort(new Error(detail));
    } else {
      const attempt = this.cancellation.get(cwd);
      if (attempt?.id !== run.meta.orchestrationId) {
        return failure(
          409,
          "This orchestration is not running in this dashboard.",
        );
      }
      const events = abortOrchestration(registry, attempt.id, {
        now: new Date(),
        useLastActivity: false,
        detail,
      });
      attempt.controller.abort(new Error(detail));
      for (const event of events) registry.publish(event);
      registry.flush();
    }
    return { status: 200, body: { ok: true } };
  }
}
