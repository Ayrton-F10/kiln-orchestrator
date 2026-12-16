/* oxlint-disable eslint/max-lines-per-function */
import { DateTime, Effect } from "effect";
import type { ServerResponse } from "node:http";
import {
  createDisplayIds,
  orchestrationDisplayKey,
  runDisplayKey,
} from "./display-ids.js";
import { makeLoggingBridge } from "./logging-bridge.js";
import {
  abortOrchestration,
  abortStandaloneRun,
  interruptedDetail,
} from "./orchestration-recovery.js";
import type { DashboardOwner } from "./orchestration-recovery.js";
import { makePublisher } from "./registry-publisher.js";
import type { DashboardRegistry } from "./registry-types.js";
import { loadForRecovery } from "./state-recovery.js";
import { saveState } from "./registry-state.js";
import type { DashboardStatePersistence } from "./registry-state.js";
import type {
  DashboardEvent,
  DashboardRun,
  OrchestrationPlan,
} from "./types.js";

const now = (): Date => DateTime.toDate(DateTime.unsafeNow());

const recoveredLaunchName = (name: string | undefined): string | undefined => {
  const trimmed = name?.trim();
  return trimmed === undefined || trimmed === "" ? "orchestration" : trimmed;
};

interface RecoveryInput {
  readonly runs: Map<string, DashboardRun>;
  readonly plans: Map<string, OrchestrationPlan>;
  readonly history: DashboardEvent[];
  readonly launches: Map<string, { readonly name?: string }>;
  readonly displayIds: ReturnType<typeof createDisplayIds>;
  readonly activeOrchestrations: Map<string, DashboardOwner>;
  readonly publish: (event: DashboardEvent) => void;
}

const recoverOrchestration =
  (input: RecoveryInput) =>
  (id: string, useLastActivity: boolean): void => {
    const launch = input.launches.get(id);
    const events = abortOrchestration(
      { runs: input.runs, plans: input.plans, history: input.history },
      id,
      {
        now: now(),
        useLastActivity,
        launchName:
          launch === undefined ? undefined : recoveredLaunchName(launch.name),
      },
    );
    input.activeOrchestrations.delete(id);
    for (const event of events) {
      input.publish(event);
    }
    if (input.plans.has(id)) {
      input.displayIds.add(orchestrationDisplayKey(id));
    }
  };

const recoverStandaloneRun =
  (input: RecoveryInput) =>
  (runId: string, useLastActivity: boolean): void => {
    const run = input.runs.get(runId);
    if (run === undefined) {
      return;
    }
    const events = abortStandaloneRun(
      { runs: input.runs, plans: input.plans, history: input.history },
      run,
      { now: now(), useLastActivity },
    );
    for (const event of events) {
      input.publish(event);
    }
  };

const recoverLoaded = (
  input: RecoveryInput,
  recover: (id: string, useLastActivity: boolean) => void,
  stopped: {
    readonly orchestration: ReadonlySet<string>;
    readonly standalone: ReadonlySet<string>;
  },
): void => {
  for (const id of stopped.orchestration) {
    recover(id, true);
  }
  const recoverStandalone = recoverStandaloneRun(input);
  for (const runId of stopped.standalone) {
    recoverStandalone(runId, true);
  }
};

const seedDisplayIds = (
  displayIds: ReturnType<typeof createDisplayIds>,
  runs: readonly DashboardRun[],
  plans: readonly OrchestrationPlan[],
): void => {
  const entries = [
    ...runs.map((run) => ({
      key: runDisplayKey(run),
      time: run.startedAt.getTime(),
    })),
    ...plans.map((plan) => ({
      key: orchestrationDisplayKey(plan.orchestrationId),
      time: Date.parse(plan.createdAt),
    })),
  ];
  entries.sort((left, right) => left.time - right.time);
  for (const { key } of entries) {
    displayIds.add(key);
  }
};

const shutdownRegistry =
  (input: {
    readonly shutdown: AbortController;
    readonly activeOrchestrations: Map<string, DashboardOwner>;
    readonly owner: DashboardOwner;
    readonly recover: (id: string, useLastActivity: boolean) => void;
    readonly flush: () => boolean;
  }): (() => void) =>
  () => {
    const { shutdown, activeOrchestrations, owner, recover, flush } = input;
    if (shutdown.signal.aborted) {
      return;
    }
    for (const [id, activeOwner] of activeOrchestrations) {
      if (activeOwner.sessionId === owner.sessionId) {
        recover(id, false);
      }
    }
    flush();
    shutdown.abort(new Error(interruptedDetail));
  };

export const createRegistry = (
  cwd: string,
  owner: DashboardOwner,
  persistence: DashboardStatePersistence,
): Effect.Effect<DashboardRegistry> =>
  Effect.gen(function* () {
    const { state, stopped, stoppedStandalone } = yield* loadForRecovery(
      cwd,
      persistence,
    );
    const {
      runs: loadedRuns,
      plans: loadedPlans,
      launches: loadedLaunches,
      orchestrationHistory: loadedOrchestrationHistory,
      history: loadedHistory,
      graph: loadedGraph,
      activeOrchestrations,
    } = state;
    const runs = new Map<string, DashboardRun>(
      loadedRuns.map((run) => [run.runId, run]),
    );
    const plans = new Map<string, OrchestrationPlan>(
      loadedPlans.map((plan) => [plan.orchestrationId, plan]),
    );
    const clients = new Set<ServerResponse>();
    const displayIds = createDisplayIds(cwd);
    seedDisplayIds(displayIds, loadedRuns, loadedPlans);
    const history: DashboardEvent[] = [...loadedHistory];
    const graph = [...loadedGraph];
    const launches = new Map(loadedLaunches);
    const shutdown = new AbortController();
    const registryRef: { current?: DashboardRegistry } = {};
    const { publish, flush } = makePublisher({
      runs,
      history,
      clients,
      activeOrchestrations,
      displayIds,
      owner,
      save: () =>
        registryRef.current !== undefined &&
        saveState(registryRef.current, persistence),
      aborted: () => shutdown.signal.aborted,
    });
    const recoveryInput = {
      runs,
      plans,
      history,
      launches,
      displayIds,
      activeOrchestrations,
      publish,
    };
    const recover = recoverOrchestration(recoveryInput);
    const registry: DashboardRegistry = {
      cwd,
      sessionId: owner.sessionId,
      stateGeneration: state.generation,
      stateRevision: state.stateRevision,
      stateError: state.stateError,
      stateReadOnly: state.stateReadOnly,
      displayIds,
      runs,
      plans,
      launches,
      orchestrationHistory: new Map(
        loadedOrchestrationHistory.map((entry) => [
          entry.orchestrationId,
          entry,
        ]),
      ),
      clients,
      history,
      graph,
      activeOrchestrations,
      publish,
      flush,
      shutdownSignal: shutdown.signal,
      shutdown: shutdownRegistry({
        shutdown,
        activeOrchestrations,
        owner,
        recover,
        flush,
      }),
      createLoggingBridge: (runId, label, meta) =>
        makeLoggingBridge(registry, { runId, label, meta }),
      createStandaloneBridge: (runId, label) =>
        makeLoggingBridge(registry, { runId, label }),
      declarePlan: (plan) => {
        plans.set(plan.orchestrationId, plan);
        publish({
          type: "plan_declared",
          runId: plan.orchestrationId,
          timestamp: now(),
        });
      },
      blockTask: (orchestrationId, taskKey) => {
        const plan = plans.get(orchestrationId);
        const task = plan?.tasks.find((candidate) => candidate.key === taskKey);
        if (task === undefined) {
          return;
        }
        task.blocked = true;
        publish({
          type: "task_blocked",
          runId: `${orchestrationId}:blocked:${taskKey}`,
          error: "A dependency failed.",
          timestamp: now(),
        });
      },
    };
    registryRef.current = registry;
    recoverLoaded(recoveryInput, recover, {
      orchestration: stopped,
      standalone: stoppedStandalone,
    });
    flush();
    return registry;
  });
