/* oxlint-disable node/no-sync, typescript/no-unsafe-type-assertion, typescript/strict-boolean-expressions */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DateTime, Effect } from "effect";
import type { JjChangeInfo } from "../JjWorkspaceManager.js";
import { readDiffMetadata } from "./run-diff-store.js";
import { makeRun } from "./run-factory.js";
import {
  dashboardOwnerSchema,
  ownerStopped,
} from "./orchestration-recovery.js";
import type { DashboardOwner } from "./orchestration-recovery.js";
import type {
  DashboardEvent,
  DashboardRun,
  OrchestrationHistory,
  OrchestrationPlan,
} from "./types.js";
import type { DashboardLaunch } from "./registry-types.js";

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

/** The subset of a registry that is persisted to disk. */
export interface PersistableRegistry {
  readonly cwd: string;
  readonly runs: Map<string, DashboardRun>;
  readonly plans: Map<string, OrchestrationPlan>;
  readonly launches: Map<string, DashboardLaunch>;
  readonly orchestrationHistory: Map<string, OrchestrationHistory>;
  readonly history: DashboardEvent[];
  readonly graph: JjChangeInfo[];
  readonly activeOrchestrations: Map<string, DashboardOwner>;
}

/** Persist the registry, atomically. Returns false when the write failed. */
export const saveState = (registry: PersistableRegistry): boolean => {
  const target = statePath(registry.cwd);
  const temporary = `${target}.${String(process.pid)}.tmp`;
  try {
    mkdirSync(join(registry.cwd, STATE_DIR), { recursive: true });
    const data = {
      runs: [...registry.runs.values()].map((run) => serializeRun(run)),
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

interface LoadedState {
  readonly runs: DashboardRun[];
  readonly plans: OrchestrationPlan[];
  readonly launches?: [string, DashboardLaunch][];
  readonly orchestrationHistory: OrchestrationHistory[];
  readonly history: DashboardEvent[];
  readonly graph: JjChangeInfo[];
  readonly activeOrchestrations: Map<string, DashboardOwner>;
}

const emptyState = (): LoadedState => ({
  runs: [],
  plans: [],
  orchestrationHistory: [],
  history: [],
  graph: [],
  activeOrchestrations: new Map(),
});

const loadRuns = (rawRuns: Record<string, unknown>[]): DashboardRun[] =>
  rawRuns.map((r) => {
    const entry = makeRun(String(r.runId), String(r.label), {
      workspaceName: r.workspaceName as string | undefined,
      vcs: r.vcs as "git" | "jj" | undefined,
      meta: r.meta as DashboardRun["meta"],
    });
    entry.status = (r.status as DashboardRun["status"]) ?? "completed";
    entry.iteration = (r.iteration as number) ?? 0;
    (entry as { startedAt: Date }).startedAt = r.startedAt
      ? DateTime.toDate(
          DateTime.unsafeMake(r.startedAt as string | number | Date),
        )
      : entry.startedAt;
    if (r.finishedAt) {
      entry.finishedAt = DateTime.toDate(
        DateTime.unsafeMake(r.finishedAt as string | number | Date),
      );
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

const loadActiveOrchestrations = (
  raw: [string, unknown][] | undefined,
): Map<string, DashboardOwner> => {
  const activeOrchestrations = new Map<string, DashboardOwner>();
  for (const [id, value] of raw ?? []) {
    const owner = dashboardOwnerSchema.safeParse(value);
    if (owner.success) {
      activeOrchestrations.set(id, owner.data);
    }
  }
  return activeOrchestrations;
};

export const loadState = (cwd: string): LoadedState => {
  try {
    const path = statePath(cwd);
    if (!existsSync(path)) {
      return emptyState();
    }
    const raw = JSON.parse(readFileSync(path, "utf8")) as {
      runs?: Record<string, unknown>[];
      plans?: OrchestrationPlan[];
      launches?: [string, DashboardLaunch][];
      orchestrationHistory?: OrchestrationHistory[];
      history?: DashboardEvent[];
      graph?: JjChangeInfo[];
      activeOrchestrations?: [string, unknown][];
    };
    return {
      runs: loadRuns(raw.runs ?? []),
      plans: raw.plans ?? [],
      launches: raw.launches,
      orchestrationHistory: raw.orchestrationHistory ?? [],
      history: raw.history ?? [],
      graph: raw.graph ?? [],
      activeOrchestrations: loadActiveOrchestrations(raw.activeOrchestrations),
    };
  } catch {
    return emptyState();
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

/** Load the persisted state and decide which orchestrations are gone. */
export const loadForRecovery = (cwd: string) => {
  const inspect = () =>
    Effect.gen(function* () {
      const revision = stateRevision(cwd);
      const state = loadState(cwd);
      const stopped = new Set<string>();
      const probed = new Map<string, boolean>();
      for (const [id, owner] of state.activeOrchestrations) {
        let isStopped = probed.get(owner.sessionId);
        if (isStopped === undefined) {
          isStopped = yield* ownerStopped(owner);
          probed.set(owner.sessionId, isStopped);
        }
        if (isStopped) {
          stopped.add(id);
        }
      }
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
    });
  return Effect.gen(function* () {
    let result = yield* inspect();
    // A live owner can flush its terminal state while its listener is closing.
    if (result.stopped.size > 0 && result.revision !== stateRevision(cwd)) {
      result = yield* inspect();
      if (result.revision !== stateRevision(cwd)) {
        return { state: loadState(cwd), stopped: new Set<string>() };
      }
    }
    return result;
  });
};
