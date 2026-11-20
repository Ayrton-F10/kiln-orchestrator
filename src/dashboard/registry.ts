/* oxlint-disable node/no-sync, eslint/curly, eslint/max-lines-per-function, typescript/array-type, typescript/no-base-to-string, typescript/no-unsafe-type-assertion, typescript/strict-boolean-expressions, unicorn/no-array-callback-reference */
import { DateTime } from "effect";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { LoggingOption } from "../run.js";
import type { JjChangeInfo } from "../JjWorkspaceManager.js";
import type {
  DashboardEvent,
  DashboardRun,
  OrchestrationPlan,
  RunMeta,
} from "./types.js";

export interface DashboardRegistry {
  readonly cwd: string;
  readonly runs: Map<string, DashboardRun>;
  readonly plans: Map<string, OrchestrationPlan>;
  readonly clients: Set<ServerResponse>;
  readonly history: DashboardEvent[];
  readonly graph: JjChangeInfo[];
  readonly publish: (event: DashboardEvent) => void;
  readonly flush: () => void;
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
  error: run.error,
  meta: run.meta,
  status: run.status,
  iteration: run.iteration,
  startedAt: run.startedAt.toISOString(),
  finishedAt: run.finishedAt?.toISOString(),
  latestChanges: run.latestChanges,
  events: run.events,
});

const saveState = (registry: DashboardRegistry): void => {
  try {
    mkdirSync(join(registry.cwd, STATE_DIR), { recursive: true });
    const data = {
      runs: [...registry.runs.values()].map(serializeRun),
      plans: [...registry.plans.values()],
      history: registry.history,
      graph: registry.graph,
    };
    writeFileSync(statePath(registry.cwd), JSON.stringify(data));
  } catch {
    // Persistence is best-effort.
  }
};

const loadState = (
  cwd: string,
): {
  runs: DashboardRun[];
  plans: OrchestrationPlan[];
  history: DashboardEvent[];
  graph: JjChangeInfo[];
} => {
  try {
    const p = statePath(cwd);
    if (!existsSync(p)) return { runs: [], plans: [], history: [], graph: [] };
    const raw = JSON.parse(readFileSync(p, "utf8")) as {
      runs?: Array<Record<string, unknown>>;
      plans?: OrchestrationPlan[];
      history?: DashboardEvent[];
      graph?: JjChangeInfo[];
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
      entry.error = r.error as string | undefined;
      entry.latestChanges =
        (r.latestChanges as DashboardRun["latestChanges"]) ?? [];
      const loadedEvents = (r.events as DashboardRun["events"]) ?? [];
      entry.events.length = 0;
      entry.events.push(...loadedEvents);
      return entry;
    });
    return {
      runs,
      plans: raw.plans ?? [],
      history: raw.history ?? [],
      graph: raw.graph ?? [],
    };
  } catch {
    return { runs: [], plans: [], history: [], graph: [] };
  }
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
  if (!registry.runs.has(runId)) {
    const entry = makeRun(runId, label, { meta });
    registry.runs.set(runId, entry);
    registry.publish({
      type: "run_started",
      runId,
      timestamp: entry.startedAt,
    });
  } else if (meta !== undefined) {
    registry.runs.get(runId)!.meta = meta;
  }
  return {
    type: "file",
    path: join(registry.cwd, STATE_DIR, "logs", `${runId}.log`),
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

export const createRegistry = (cwd: string): DashboardRegistry => {
  const {
    runs: loadedRuns,
    plans: loadedPlans,
    history: loadedHistory,
    graph: loadedGraph,
  } = loadState(cwd);
  const runs = new Map<string, DashboardRun>(
    loadedRuns.map((r) => [r.runId, r]),
  );
  const plans = new Map<string, OrchestrationPlan>(
    loadedPlans.map((plan) => [plan.orchestrationId, plan]),
  );
  const clients = new Set<ServerResponse>();
  const history: DashboardEvent[] = [...loadedHistory];
  const graph: JjChangeInfo[] = [...loadedGraph];
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleSave = (): void => {
    if (saveTimer !== null) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveState(registry);
    }, 1000);
  };
  const publish = (event: DashboardEvent): void => {
    history.push(event);
    if (history.length > 2000) {
      history.shift();
    }
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of clients) {
      client.write(payload);
    }
    scheduleSave();
  };
  const flush = (): void => {
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    saveState(registry);
  };
  const registry: DashboardRegistry = {
    cwd,
    runs,
    plans,
    clients,
    history,
    graph,
    publish,
    flush,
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

  const flushOnExit = (): void => {
    flush();
  };
  process.on("exit", flushOnExit);
  process.on("SIGINT", () => {
    flushOnExit();
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    flushOnExit();
    process.exit(0);
  });

  return registry;
};
