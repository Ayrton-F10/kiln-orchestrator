/** A `SandcastleDashboard` over HTTP: the orchestration runs here, the server
 * owns the plan, runs and events. The client mirrors them so the orchestration
 * can read what it created. `trackRun` is unsupported; the server runs no
 * agents in Phase 1. */
import { basename, join } from "node:path";
import type { AgentStreamEvent, LoggingOption } from "../adapters/run.js";

import { applyEventToRun } from "../../dashboard/apply-event.js";

import type {
  DashboardEvent,
  DashboardRun,
  OrchestrationPlan,
  RunMeta,
  SandcastleDashboard,
} from "../../dashboard/types.js";
import { makeRun } from "../../dashboard/run-factory.js";
import { runLogFilename } from "../../dashboard/run-log-path.js";
import { sendRequest } from "./transport.js";

/** How to reach one live Kiln server. */
export interface RemoteDashboardOptions {
  /** Base URL the discovery file advertises, such as `http://127.0.0.1:3417`. */
  readonly url: string;
  /** Bearer token the server wrote to its discovery entry. */
  readonly token: string;
  /** Workspace root the events belong to. */
  readonly cwd: string;
  /** VCS used by the workspace, when known. */
  readonly vcs?: "git" | "jj";
}

/** A remote dashboard, plus a way to wait for and surface queued updates. */
export interface RemoteDashboard extends SandcastleDashboard {
  /** The bridge always logs to a local file and forwards agent events. */
  readonly createLoggingBridge: (
    runId: string,
    label: string,
    meta: RunMeta,
  ) => Extract<LoggingOption, { type: "file" }>;
  /** A standalone bridge always logs to a local file too. */
  readonly createStandaloneBridge: (
    runId: string,
    label: string,
  ) => Extract<LoggingOption, { type: "file" }>;
  /**
   * Wait for every queued update, then throw if the server rejected any. The
   * CLI calls this before it exits so a dropped connection is not silent.
   */
  readonly flush: () => Promise<void>;
}

interface ClientState {
  readonly options: RemoteDashboardOptions;
  readonly runs: Map<string, DashboardRun>;
  readonly plans: Map<string, OrchestrationPlan>;
  readonly workspaces: Map<
    string,
    { readonly cwd: string; readonly label: string }
  >;
  readonly pending: Set<Promise<void>>;
  readonly failures: Error[];
  warned: boolean;
}

const createState = (options: RemoteDashboardOptions): ClientState => ({
  options,
  runs: new Map(),
  plans: new Map(),
  workspaces: new Map([
    [options.cwd, { cwd: options.cwd, label: basename(options.cwd) }],
  ]),
  pending: new Set(),
  failures: [],
  warned: false,
});

const send = (state: ClientState, path: string, body: unknown): void => {
  const started = sendRequest({
    target: state.options,
    method: "POST",
    path,
    body,
  }).catch((error: unknown) => {
    const failure = error instanceof Error ? error : new Error(String(error));
    state.failures.push(failure);
    if (!state.warned) {
      state.warned = true;
      process.stderr.write(`kiln: ${failure.message}\n`);
    }
  });
  state.pending.add(started);
  void started.finally(() => {
    state.pending.delete(started);
  });
};

const flush = (state: ClientState): Promise<void> =>
  Promise.allSettled(state.pending).then(() => {
    const [first] = state.failures;
    if (first === undefined) {
      return undefined;
    }
    throw new Error(
      `The Kiln server could not accept ${String(state.failures.length)} update(s): ${first.message}`,
    );
  });

interface BridgeInput {
  readonly runId: string;
  readonly label: string;
  readonly meta?: RunMeta;
}

const ensureRun = (state: ClientState, input: BridgeInput): DashboardRun => {
  const { runId, label, meta } = input;
  const existing = state.runs.get(runId);
  if (existing !== undefined && existing.status === "running") {
    if (meta !== undefined) {
      existing.meta = meta;
    }
    return existing;
  }
  // A terminal run id can start again: a phase that reruns, or a phase shared
  // by every wave, like the merger. Reopen it as a fresh run, keeping what
  // the dashboard already showed for it.
  const run = makeRun(runId, label, {
    ...(meta === undefined ? {} : { meta }),
    ...(state.options.vcs === undefined ? {} : { vcs: state.options.vcs }),
  });
  if (existing !== undefined) {
    run.events.push(...existing.events);
    run.checkpoint = existing.checkpoint;
  }
  state.runs.set(runId, run);
  send(state, "/api/ingest/run", {
    runId,
    label,
    ...(meta === undefined ? {} : { meta }),
    ...(state.options.vcs === undefined ? {} : { vcs: state.options.vcs }),
    startedAt: run.startedAt.toISOString(),
  });
  return run;
};

const createBridge = (
  state: ClientState,
  input: BridgeInput,
): Extract<LoggingOption, { type: "file" }> => {
  const { runId } = input;
  ensureRun(state, input);
  return {
    type: "file",
    path: join(state.options.cwd, ".sandcastle", "logs", runLogFilename(runId)),
    onAgentStreamEvent: (event: AgentStreamEvent) => {
      const run = state.runs.get(runId);
      if (run !== undefined) {
        run.events.push(event);
        if (run.events.length > 2000) {
          run.events.shift();
        }
        run.iteration = event.iteration;
      }
      send(state, "/api/ingest/event", {
        type: "agent",
        runId,
        ...(run?.workspaceName === undefined
          ? {}
          : { workspaceName: run.workspaceName }),
        event,
        timestamp: event.timestamp,
      });
    },
  };
};

const declarePlan = (state: ClientState, plan: OrchestrationPlan): void => {
  state.plans.set(plan.orchestrationId, plan);
  send(state, "/api/ingest/plan", plan);
};

const blockTask = (
  state: ClientState,
  orchestrationId: string,
  taskKey: string,
): void => {
  const plan = state.plans.get(orchestrationId);
  const task = plan?.tasks.find((candidate) => candidate.key === taskKey);
  if (task !== undefined) {
    task.blocked = true;
  }
  send(state, "/api/ingest/block", { orchestrationId, taskKey });
};

const publishEvent = (state: ClientState, event: DashboardEvent): void => {
  const run = state.runs.get(event.runId);
  if (run !== undefined) {
    applyEventToRun(run, event);
  }
  send(state, "/api/ingest/event", event);
};

const addWorkspace = (state: ClientState, cwd: string): Promise<void> =>
  sendRequest({
    target: state.options,
    method: "POST",
    path: "/api/workspaces",
    body: { cwd },
  }).then(() => {
    state.workspaces.set(cwd, { cwd, label: basename(cwd) });
    return undefined;
  });

const removeWorkspace = (state: ClientState, cwd: string): Promise<boolean> =>
  sendRequest({
    target: state.options,
    method: "DELETE",
    path: `/api/workspaces?cwd=${encodeURIComponent(cwd)}`,
  }).then(
    () => {
      state.workspaces.delete(cwd);
      return true;
    },
    () => false,
  );

export const createRemoteDashboard = (
  options: RemoteDashboardOptions,
): RemoteDashboard => {
  const state = createState(options);
  return {
    url: options.url,
    runs: state.runs,
    plans: state.plans,
    workspaces: state.workspaces,
    flush: () => flush(state),
    createLoggingBridge: (runId, label, meta) =>
      createBridge(state, { runId, label, meta }),
    createStandaloneBridge: (runId, label) =>
      createBridge(state, { runId, label }),
    declarePlan: (plan) => {
      declarePlan(state, plan);
    },
    blockTask: (orchestrationId, taskKey) => {
      blockTask(state, orchestrationId, taskKey);
    },
    publish: (event) => {
      publishEvent(state, event);
    },
    trackRun: () =>
      Promise.reject(
        new Error(
          "The remote dashboard cannot start a run; use --local to run the agent in this process.",
        ),
      ),
    addWorkspace: (cwd) => addWorkspace(state, cwd),
    removeWorkspace: (cwd) => removeWorkspace(state, cwd),
    close: () => flush(state),
  };
};
