import { Service } from "@deepseek-ai/cordis";
import type { Context } from "@deepseek-ai/cordis";
import { Effect } from "effect";
import { validateOrchestrationState } from "../OrchestrateServicePrepare.js";
import { beginLaunch, isOrchestrationRunning } from "./launch.js";
import {
  abortOrchestration,
  abortStandaloneRun,
} from "./orchestration-recovery.js";
import type { DashboardLaunch, DashboardRegistry } from "./registry-types.js";
import { canRerun } from "./rerun.js";
import { checkReviewEngine } from "./review-agent.js";
import { now } from "./run-factory.js";
import type {
  DashboardEvent,
  DashboardRun,
  SandcastleDashboard,
} from "./types.js";

interface ActionResult {
  readonly status: number;
  readonly body:
    | { readonly ok: true }
    | { readonly error: string; readonly detail?: string };
}

const failure = (status: number, error: string): ActionResult => ({
  status,
  body: { error },
});

const publishAbort = (
  registry: DashboardRegistry,
  events: readonly DashboardEvent[],
): void => {
  for (const event of events) {
    registry.publish(event);
  }
  registry.flush();
};

/** Validate a resumable step's workspace and review engine before rerunning it. */
const launchPreflight = (
  cwd: string,
  launch: DashboardLaunch,
  run: DashboardRun,
) =>
  Effect.gen(function* () {
    const stateError = yield* validateOrchestrationState({
      cwd,
      flags: launch.flags,
      retryRun: run,
    }).pipe(
      Effect.match({
        onFailure: (error) => error.message,
        onSuccess: () => undefined,
      }),
    );
    if (stateError !== undefined) {
      return failure(400, stateError);
    }
    const reviewStatus = yield* checkReviewEngine(
      cwd,
      launch.flags.reviewAgent,
    );
    return reviewStatus === undefined
      ? undefined
      : { status: 400, body: reviewStatus };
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
    ctx.effect(
      () => () =>
        this.ctx.kilnDashboard
          .close()
          .then(() => Promise.allSettled(this.running))
          .then(() => undefined),
    );
  }

  private readonly dashboard: () => SandcastleDashboard;

  isRunning(cwd: string): boolean {
    return isOrchestrationRunning(cwd);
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
    if (workspace === undefined) {
      return failure(404, "Workspace not found");
    }
    const { registry } = workspace;
    if (registry.shutdownSignal.aborted) {
      return failure(503, "Dashboard is closing.");
    }
    if (isOrchestrationRunning(cwd)) {
      return failure(409, `An orchestration is already running in ${cwd}`);
    }
    const controller = new AbortController();
    this.cancellation.set(cwd, { id: orchestrationId, controller });
    beginLaunch({
      cwd,
      registry,
      dashboard: this.dashboard(),
      orchestrationId,
      launch,
      ...(prompt === undefined ? {} : { prompt }),
      ...(retryRun === undefined ? {} : { retryRun }),
      controller,
      cancellation: this.cancellation,
      running: this.running,
    });
    return { status: 202, body: { ok: true } };
  }

  rerun(cwd: string, runId: string) {
    return Effect.gen(this, function* () {
      const workspace = this.ctx.kilnDashboard.getWorkspace(cwd);
      if (workspace === undefined) {
        return failure(404, "Run not found");
      }
      const { registry } = workspace;
      const run = registry.runs.get(runId);
      if (run === undefined) {
        return failure(404, "Run not found");
      }
      if (!canRerun(registry, run) || run.meta === undefined) {
        return failure(409, "This step has no resumable failure.");
      }
      const { orchestrationId } = run.meta;
      const launch = registry.launches.get(orchestrationId);
      if (launch === undefined) {
        return failure(409, "This step has no resumable failure.");
      }
      const preflightError = yield* launchPreflight(cwd, launch, run);
      if (preflightError !== undefined) {
        return preflightError;
      }
      if (registry.runs.get(run.runId) !== run || !canRerun(registry, run)) {
        return failure(409, "This step has already changed.");
      }
      return this.launch(cwd, { orchestrationId, launch, retryRun: run });
    });
  }

  abort(cwd: string, runId: string): ActionResult {
    const registry = this.ctx.kilnDashboard.getWorkspace(cwd)?.registry;
    const run = registry?.runs.get(runId);
    if (registry === undefined || run === undefined) {
      return failure(404, "Run not found");
    }
    if (run.status !== "running") {
      return failure(409, "This run is no longer active.");
    }
    const detail = "Aborted from dashboard";
    let events: DashboardEvent[];
    if (run.meta === undefined) {
      run.abortController.abort(new Error(detail));
      events = abortStandaloneRun(registry, run, {
        now: now(),
        useLastActivity: false,
        detail,
      });
    } else {
      const attempt = this.cancellation.get(cwd);
      if (attempt?.id !== run.meta.orchestrationId) {
        return failure(
          409,
          "This orchestration is not running in this dashboard.",
        );
      }
      events = abortOrchestration(registry, attempt.id, {
        now: now(),
        useLastActivity: false,
        detail,
      });
      attempt.controller.abort(new Error(detail));
    }
    publishAbort(registry, events);
    return { status: 200, body: { ok: true } };
  }
}
