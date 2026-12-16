import { request } from "node:http";
import { DateTime, Effect } from "effect";
import { z } from "zod";
import type {
  DashboardEvent,
  DashboardRun,
  OrchestrationPlan,
} from "./types.js";

export const dashboardSessionPath = "/api/internal/dashboard-session";
export const dashboardSessionHeader = "x-kiln-dashboard-session";

export const dashboardOwnerSchema = z.object({
  pid: z.number().int().positive(),
  port: z.number().int().min(1).max(65_535),
  sessionId: z.uuid(),
});
export type DashboardOwner = z.infer<typeof dashboardOwnerSchema>;

const hasCode = (error: unknown, code: string): boolean =>
  error instanceof Error && "code" in error && error.code === code;

/** Recover only when there is positive evidence that this session is gone. */
export const ownerStopped = (owner: DashboardOwner): Effect.Effect<boolean> =>
  Effect.suspend(() => {
    try {
      process.kill(owner.pid, 0);
    } catch (error) {
      if (hasCode(error, "ESRCH")) {
        return Effect.succeed(true);
      }
      if (!hasCode(error, "EPERM")) {
        return Effect.succeed(false);
      }
    }
    return Effect.async<boolean>((resume) => {
      const probe = request({
        host: "127.0.0.1",
        port: owner.port,
        path: dashboardSessionPath,
        headers: { [dashboardSessionHeader]: owner.sessionId },
        agent: false,
        signal: AbortSignal.timeout(1000),
      });
      probe.once("response", (response) => {
        const stopped =
          response.statusCode !== 204 ||
          response.headers[dashboardSessionHeader] !== owner.sessionId;
        response.destroy();
        resume(Effect.succeed(stopped));
      });
      probe.once("error", (error) => {
        resume(Effect.succeed(hasCode(error, "ECONNREFUSED")));
      });
      probe.end();
      return Effect.sync(() => {
        probe.destroy();
      });
    });
  });

export const interruptedDetail =
  "Kiln stopped before recording a final result.";

interface OrchestrationSnapshot {
  readonly runs: Map<string, DashboardRun>;
  readonly plans: Map<string, OrchestrationPlan>;
  readonly history: readonly DashboardEvent[];
}

const lastActivity = (
  attempt: {
    readonly id: string;
    readonly phases: readonly DashboardRun[];
    readonly plan: OrchestrationPlan | undefined;
  },
  history: readonly DashboardEvent[],
  fallback: Date,
): Date => {
  const { id, phases, plan } = attempt;
  let latest = Number.NEGATIVE_INFINITY;
  const observe = (timestamp: Date | string | undefined): void => {
    if (timestamp === undefined) {
      return;
    }
    const value = DateTime.toDate(DateTime.unsafeMake(timestamp)).getTime();
    if (Number.isFinite(value)) {
      latest = Math.max(latest, value);
    }
  };
  observe(plan?.createdAt);
  for (const run of phases) {
    observe(run.startedAt);
    observe(run.finishedAt);
    observe(run.events.at(-1)?.timestamp);
  }
  const phaseIds = new Set(phases.map((run) => run.runId));
  for (const event of history) {
    if (
      phaseIds.has(event.runId) ||
      event.runId === id ||
      event.runId.startsWith(`${id}:task:`) ||
      event.runId.startsWith(`${id}:blocked:`)
    ) {
      observe(event.timestamp);
    }
  }
  return Number.isFinite(latest)
    ? DateTime.toDate(DateTime.unsafeMake(latest))
    : fallback;
};

const abortRunningRun = (
  run: DashboardRun,
  timestamp: Date,
  detail: string,
): DashboardEvent | undefined => {
  if (run.status !== "running") {
    return undefined;
  }
  run.status = "aborted";
  run.finishedAt = timestamp;
  run.error = detail;
  return {
    type: "run_aborted",
    runId: run.runId,
    timestamp,
    error: detail,
  };
};

const abortRunningPhases = (
  phases: readonly DashboardRun[],
  timestamp: Date,
  detail: string,
): DashboardEvent[] => {
  const events: DashboardEvent[] = [];
  for (const run of phases) {
    const event = abortRunningRun(run, timestamp, detail);
    if (event !== undefined) {
      events.push(event);
    }
  }
  return events;
};

/** Mark one running standalone run as aborted and report the event. */
export const abortStandaloneRun = (
  snapshot: OrchestrationSnapshot,
  run: DashboardRun,
  options: {
    now: Date;
    useLastActivity: boolean;
    detail?: string;
  },
): DashboardEvent[] => {
  if (run.status !== "running") {
    return [];
  }
  const timestamp = options.useLastActivity
    ? lastActivity(
        { id: run.runId, phases: [run], plan: undefined },
        snapshot.history,
        options.now,
      )
    : options.now;
  const detail = options.detail ?? interruptedDetail;
  const event = abortRunningRun(run, timestamp, detail);
  return event === undefined ? [] : [event];
};

export const abortOrchestration = (
  snapshot: OrchestrationSnapshot,
  id: string,
  options: {
    now: Date;
    useLastActivity: boolean;
    launchName?: string;
    detail?: string;
  },
): DashboardEvent[] => {
  const phases = [...snapshot.runs.values()].filter(
    (run) => run.meta?.orchestrationId === id,
  );
  const plan = snapshot.plans.get(id);
  const timestamp = options.useLastActivity
    ? lastActivity({ id, phases, plan }, snapshot.history, options.now)
    : options.now;
  const detail = options.detail ?? interruptedDetail;
  const events = abortRunningPhases(phases, timestamp, detail);

  // An interrupted planner normally supplies the status for a group without a
  // plan. If planning had just finished, keep the completed planner and record
  // the interruption on its parent.
  const [first] = phases;
  const name = first?.meta?.orchestrationName ?? options.launchName;
  const createdAt = first?.startedAt ?? timestamp;
  const parent =
    plan ??
    (events.length === 0 && name !== undefined
      ? {
          orchestrationId: id,
          name,
          createdAt: createdAt.toISOString(),
          globalPhases: ["planner"] as const,
          taskPhases: [],
          tasks: [],
        }
      : undefined);
  if (parent !== undefined && parent.outcome === undefined) {
    parent.outcome = {
      status: "aborted",
      finishedAt: timestamp.toISOString(),
      detail,
    };
    snapshot.plans.set(id, parent);
    events.push({ type: "orchestration_finished", runId: id, timestamp });
  }
  return events;
};
