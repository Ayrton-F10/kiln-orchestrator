/* oxlint-disable node/no-sync, eslint/curly, eslint/max-lines-per-function, typescript/array-type, typescript/no-base-to-string, typescript/no-unsafe-type-assertion, typescript/strict-boolean-expressions, unicorn/no-array-callback-reference */
import { DateTime, Effect } from "effect";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import type { OrchestrateFlags } from "../orchestrate/config.js";
import type { LoggingOption } from "../run.js";
import type { JjChangeInfo } from "../JjWorkspaceManager.js";
import {
  createDisplayIds,
  orchestrationDisplayKey,
  runDisplayKey,
} from "./display-ids.js";
import {
  abortOrchestration,
  dashboardOwnerSchema,
  interruptedDetail,
  ownerStopped,
} from "./orchestration-recovery.js";
import type { DashboardOwner } from "./orchestration-recovery.js";
import {
  readDiffMetadata,
  removeRunDiff,
  storeRunDiff,
} from "./run-diff-store.js";
import type {
  DashboardEvent,
  DashboardRun,
  OrchestrationHistory,
  OrchestrationPlan,
  RunMeta,
} from "./types.js";

export interface DashboardLaunch {
  readonly taskFile: string;
  readonly name?: string;
  readonly flags: OrchestrateFlags;
}

export interface DashboardRegistry {
  readonly activeOrchestrations: Map<string, DashboardOwner>;
  readonly launches: Map<string, DashboardLaunch>;
  readonly displayIds: ReturnType<typeof createDisplayIds>;
  readonly cwd: string;
  readonly runs: Map<string, DashboardRun>;
  readonly plans: Map<string, OrchestrationPlan>;
  readonly orchestrationHistory: Map<string, OrchestrationHistory>;
  readonly clients: Set<ServerResponse>;
  readonly history: DashboardEvent[];
  readonly graph: JjChangeInfo[];
  readonly publish: (event: DashboardEvent) => void;
  readonly flush: (force?: boolean) => boolean;
  readonly shutdown: () => void;
  readonly shutdownSignal: AbortSignal;
  readonly createLoggingBridge: (
    runId: string,
    label: string,
    meta: RunMeta,
  ) => Extract<LoggingOption, { type: "file" }>;
  readonly createStandaloneBridge: (
    runId: string,
    label: string,
  ) => Extract<LoggingOption, { type: "file" }>;
  readonly declarePlan: (plan: OrchestrationPlan) => void;
  readonly blockTask: (orchestrationId: string, taskKey: string) => void;
}

export const now = (): Date => DateTime.toDate(DateTime.unsafeNow());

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

const STATE_DIR = ".sandcastle";
const STATE_FILE = "dashboard-state.json";

const statePath = (cwd: string): string => join(cwd, STATE_DIR, STATE_FILE);

const serializeRun = (run: DashboardRun): Record<string, unknown> => ({
  runId: run.runId,
  label: run.label,
  workspaceName: run.workspaceName,
  vcs: run.vcs,
  issueRef: run.issueRef,
  issue: run.issue,
  reportPath: run.reportPath,
  partial: run.partial,
  checkpoint: run.checkpoint,
  error: run.error,
  meta: run.meta,
  status: run.status,
  iteration: run.iteration,
  startedAt: run.startedAt.toISOString(),
  finishedAt: run.finishedAt?.toISOString(),
  latestChanges: run.latestChanges,
  recordedDiff: run.recordedDiff,
  events: run.events,
});

const saveState = (registry: DashboardRegistry): boolean => {
  const target = statePath(registry.cwd);
  const temporary = `${target}.${process.pid}.tmp`;
  try {
    mkdirSync(join(registry.cwd, STATE_DIR), { recursive: true });
    const data = {
      runs: [...registry.runs.values()].map(serializeRun),
      plans: [...registry.plans.values()],
      launches: [...registry.launches.entries()],
      orchestrationHistory: [...registry.orchestrationHistory.values()],
      history: registry.history,
      graph: registry.graph,
      activeOrchestrations: [...registry.activeOrchestrations],
    };
    writeFileSync(temporary, JSON.stringify(data));
    renameSync(temporary, target);
    return true;
  } catch {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // A failure to remove a temporary file must not stop the dashboard.
    }
    return false;
  }
};

const loadState = (
  cwd: string,
): {
  runs: DashboardRun[];
  plans: OrchestrationPlan[];
  launches?: [string, DashboardLaunch][];
  orchestrationHistory: OrchestrationHistory[];
  history: DashboardEvent[];
  graph: JjChangeInfo[];
  activeOrchestrations: Map<string, DashboardOwner>;
} => {
  try {
    const p = statePath(cwd);
    if (!existsSync(p))
      return {
        runs: [],
        plans: [],
        orchestrationHistory: [],
        history: [],
        graph: [],
        activeOrchestrations: new Map(),
      };
    const raw = JSON.parse(readFileSync(p, "utf8")) as {
      runs?: Array<Record<string, unknown>>;
      plans?: OrchestrationPlan[];
      launches?: [string, DashboardLaunch][];
      orchestrationHistory?: OrchestrationHistory[];
      history?: DashboardEvent[];
      graph?: JjChangeInfo[];
      activeOrchestrations?: [string, unknown][];
    };
    const runs = (raw.runs ?? []).map((r) => {
      const entry = makeRun(String(r.runId), String(r.label), {
        workspaceName: r.workspaceName as string | undefined,
        vcs: r.vcs as "git" | "jj" | undefined,
        meta: r.meta as RunMeta | undefined,
      });
      entry.status = (r.status as DashboardRun["status"]) ?? "completed";
      entry.iteration = (r.iteration as number) ?? 0;
      (entry as { startedAt: Date }).startedAt = r.startedAt
        ? new Date(String(r.startedAt))
        : entry.startedAt;
      if (r.finishedAt) {
        entry.finishedAt = new Date(String(r.finishedAt));
      }
      entry.issueRef = r.issueRef as string | undefined;
      entry.issue = r.issue as DashboardRun["issue"];
      entry.reportPath = r.reportPath as string | undefined;
      entry.partial = r.partial as boolean | undefined;
      entry.checkpoint = r.checkpoint as DashboardRun["checkpoint"];
      entry.error = r.error as string | undefined;
      entry.latestChanges =
        (r.latestChanges as DashboardRun["latestChanges"]) ?? [];
      entry.recordedDiff = readDiffMetadata(r.recordedDiff);
      const loadedEvents = (r.events as DashboardRun["events"]) ?? [];
      entry.events.length = 0;
      entry.events.push(...loadedEvents);
      return entry;
    });
    const activeOrchestrations = new Map<string, DashboardOwner>();
    for (const [id, value] of raw.activeOrchestrations ?? []) {
      const owner = dashboardOwnerSchema.safeParse(value);
      if (owner.success) activeOrchestrations.set(id, owner.data);
    }
    return {
      runs,
      plans: raw.plans ?? [],
      launches: raw.launches,
      orchestrationHistory: raw.orchestrationHistory ?? [],
      history: raw.history ?? [],
      graph: raw.graph ?? [],
      activeOrchestrations,
    };
  } catch {
    return {
      runs: [],
      plans: [],
      orchestrationHistory: [],
      history: [],
      graph: [],
      activeOrchestrations: new Map(),
    };
  }
};

const stateRevision = (cwd: string): string | undefined => {
  try {
    const info = statSync(statePath(cwd), { bigint: true });
    return `${info.ino}:${info.mtimeNs}:${info.size}`;
  } catch {
    return undefined;
  }
};

const loadForRecovery = async (cwd: string) => {
  const inspect = async () => {
    const revision = stateRevision(cwd);
    const state = loadState(cwd);
    const stopped = new Set<string>();
    const probes = new Map<string, Promise<boolean>>();
    await Promise.all(
      [...state.activeOrchestrations].map(async ([id, owner]) => {
        let probe = probes.get(owner.sessionId);
        if (probe === undefined) {
          probe = Effect.runPromise(ownerStopped(owner));
          probes.set(owner.sessionId, probe);
        }
        if (await probe) stopped.add(id);
      }),
    );
    for (const run of state.runs) {
      const id = run.meta?.orchestrationId;
      if (
        id !== undefined &&
        run.status === "running" &&
        !state.activeOrchestrations.has(id)
      ) {
        stopped.add(id);
      }
    }
    return { state, stopped, revision };
  };
  let result = await inspect();
  // A live owner can flush its terminal state while its listener is closing.
  if (result.stopped.size > 0 && result.revision !== stateRevision(cwd)) {
    result = await inspect();
    if (result.revision !== stateRevision(cwd)) {
      return { state: loadState(cwd), stopped: new Set<string>() };
    }
  }
  return result;
};

const makeLoggingBridge = (
  registry: DashboardRegistry,
  request: { runId: string; label: string; meta?: RunMeta },
): Extract<LoggingOption, { type: "file" }> => {
  const { runId, label, meta } = request;
  try {
    mkdirSync(join(registry.cwd, STATE_DIR, "logs"), { recursive: true });
  } catch {
    // Best-effort.
  }
  const previous = registry.runs.get(runId);
  if (
    previous === undefined ||
    (meta !== undefined && previous.status !== "running")
  ) {
    const entry = makeRun(runId, label, { meta });
    if (previous !== undefined) {
      entry.events.push(...previous.events);
      entry.checkpoint = previous.checkpoint;
    }
    registry.runs.set(runId, entry);
    registry.publish({
      type: "run_started",
      runId,
      timestamp: entry.startedAt,
    });
  } else if (meta !== undefined) {
    registry.runs.get(runId)!.meta = meta;
  }
  const attempt = registry.runs.get(runId);
  let priorDiff = attempt?.recordedDiff ?? previous?.recordedDiff;
  return {
    type: "file",
    path: join(registry.cwd, STATE_DIR, "logs", `${runId}.log`),
    onRunDiff: async (diff) => {
      if (
        attempt === undefined ||
        registry.runs.get(runId) !== attempt ||
        registry.shutdownSignal.aborted
      ) {
        return;
      }
      const recorded = await storeRunDiff(registry.cwd, diff);
      if (
        registry.runs.get(runId) !== attempt ||
        registry.shutdownSignal.aborted
      ) {
        await removeRunDiff(registry.cwd, recorded);
        return;
      }
      attempt.recordedDiff = recorded;
      registry.publish({ type: "run_diff_updated", runId, timestamp: now() });
      if (registry.flush()) {
        await removeRunDiff(registry.cwd, priorDiff);
        priorDiff = recorded;
      }
    },
    onAgentStreamEvent: (event) => {
      const entry = registry.runs.get(runId);
      if (entry !== undefined) {
        entry.events.push(event);
        if (entry.events.length > 2000) {
          entry.events.shift();
        }
        entry.iteration = event.iteration;
      }
      registry.publish({
        type: "agent",
        runId,
        workspaceName: entry?.workspaceName,
        event,
        timestamp: event.timestamp,
      });
    },
  };
};

export const createRegistry = async (
  cwd: string,
  owner: DashboardOwner,
): Promise<DashboardRegistry> => {
  const { state, stopped } = await loadForRecovery(cwd);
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
    loadedRuns.map((r) => [r.runId, r]),
  );
  const plans = new Map<string, OrchestrationPlan>(
    loadedPlans.map((plan) => [plan.orchestrationId, plan]),
  );
  const clients = new Set<ServerResponse>();
  const displayIds = createDisplayIds(cwd);
  const existingEntries = [
    ...loadedRuns.map((run) => ({
      key: runDisplayKey(run),
      time: run.startedAt.getTime(),
    })),
    ...loadedPlans.map((plan) => ({
      key: orchestrationDisplayKey(plan.orchestrationId),
      time: Date.parse(plan.createdAt),
    })),
  ];
  existingEntries.sort((left, right) => left.time - right.time);
  for (const { key } of existingEntries) {
    displayIds.add(key);
  }
  const history: DashboardEvent[] = [...loadedHistory];
  const graph: JjChangeInfo[] = [...loadedGraph];
  const shutdown = new AbortController();
  let dirty = false;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleSave = (): void => {
    dirty = true;
    if (saveTimer !== null) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      flush();
    }, 1000);
  };
  const publish = (event: DashboardEvent): void => {
    if (shutdown.signal.aborted) return;
    let persistNow = false;
    let orchestrationId: string | undefined;
    if (event.type === "run_started") {
      const run = runs.get(event.runId);
      if (run !== undefined) displayIds.add(runDisplayKey(run));
      orchestrationId = run?.meta?.orchestrationId;
    } else if (event.type === "plan_declared") {
      displayIds.add(orchestrationDisplayKey(event.runId));
      orchestrationId = event.runId;
      persistNow = true;
    } else if (event.type === "orchestration_started") {
      orchestrationId = event.runId;
    } else if (event.type === "orchestration_finished") {
      persistNow = activeOrchestrations.delete(event.runId);
    }
    if (
      orchestrationId !== undefined &&
      !activeOrchestrations.has(orchestrationId)
    ) {
      activeOrchestrations.set(orchestrationId, owner);
      persistNow = true;
    }
    history.push(event);
    if (history.length > 2000) {
      history.shift();
    }
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of clients) {
      client.write(payload);
    }
    scheduleSave();
    if (persistNow) flush();
  };
  const flush = (force = false): boolean => {
    if (shutdown.signal.aborted) return false;
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!force && !dirty) return true;
    dirty = !saveState(registry);
    return !dirty;
  };
  const recover = (id: string, useLastActivity: boolean): void => {
    const launch = registry.launches.get(id);
    const eventTime = now();
    const events = abortOrchestration({ runs, plans, history }, id, {
      now: eventTime,
      useLastActivity,
      launchName:
        launch === undefined
          ? undefined
          : launch.name?.trim() || "orchestration",
    });
    activeOrchestrations.delete(id);
    dirty = true;
    for (const event of events) publish(event);
    if (plans.has(id)) displayIds.add(orchestrationDisplayKey(id));
  };
  const registry: DashboardRegistry = {
    cwd,
    displayIds,
    runs,
    plans,
    launches: new Map(loadedLaunches),
    orchestrationHistory: new Map(
      loadedOrchestrationHistory.map((entry) => [entry.orchestrationId, entry]),
    ),
    clients,
    history,
    graph,
    activeOrchestrations,
    publish,
    flush,
    shutdownSignal: shutdown.signal,
    shutdown: () => {
      if (shutdown.signal.aborted) return;
      for (const [id, activeOwner] of activeOrchestrations) {
        if (activeOwner.sessionId === owner.sessionId) recover(id, false);
      }
      flush();
      shutdown.abort(new Error(interruptedDetail));
    },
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
      if (task === undefined) return;
      task.blocked = true;
      publish({
        type: "task_blocked",
        runId: `${orchestrationId}:blocked:${taskKey}`,
        timestamp: now(),
        error: "A dependency failed.",
      });
    },
  };
  for (const id of stopped) recover(id, true);
  flush();
  return registry;
};
