import { dashboardApi } from "./dashboard-url.js";
import {
  isDashboardState,
  isIssuesResult,
  isProjectConfig,
  isWorkGraphResult,
} from "./data-source-guards.js";
import { isRecord, readJson, stringField } from "./dom.js";
import type {
  ConnectionStatus,
  DashboardRun,
  DashboardState,
  IssuesResult,
  OrchestrationHistory,
  OrchestrationHistoryEdit,
  ProjectConfig,
  StreamEvent,
  WorkGraphResult,
} from "./types.js";

import { mockIssues, mockRuns } from "./data-source-mock.js";

export { isListedIssue } from "./data-source-guards.js";
export { mockIssues, mockRuns } from "./data-source-mock.js";

export type { ProjectConfig } from "./types.js";

export interface DataSourceHandlers {
  readonly onState: (state: DashboardState) => void;
  readonly onStatus: (status: ConnectionStatus) => void;
}

/** The single seam between the UI and its data, mock or real. */
export interface DataSource {
  readonly getState: () => Promise<DashboardState>;
  readonly getProjectConfig: (signal: AbortSignal) => Promise<ProjectConfig>;
  /** List this workspace's open issues, or why they cannot be listed. */
  readonly getIssues: (signal: AbortSignal) => Promise<IssuesResult>;
  /** Read this workspace's durable issue/sub-issue graph. */
  readonly getWorkGraph: (signal: AbortSignal) => Promise<WorkGraphResult>;
  /** Subscribe to live updates. Returns an unsubscribe function. */
  readonly subscribe: (handlers: DataSourceHandlers) => () => void;
  readonly abort: (runId: string) => Promise<void>;
  readonly rerun: (runId: string) => Promise<void>;
  readonly editHistory: (
    id: string,
    edit: OrchestrationHistoryEdit,
  ) => Promise<OrchestrationHistory>;
}

const isOrchestrationHistory = (
  value: unknown,
): value is OrchestrationHistory =>
  isRecord(value) &&
  stringField(value, "orchestrationId") !== undefined &&
  Array.isArray(value.tags) &&
  value.tags.every((tag: unknown) => typeof tag === "string") &&
  typeof value.archived === "boolean";

const messageFrom = async (
  response: Response,
  fallback: string,
): Promise<string> => {
  const payload: unknown = await response.json().catch(() => null);
  return isRecord(payload)
    ? (stringField(payload, "error") ?? fallback)
    : fallback;
};

/** In-memory data source that simulates SSE updates on a timer. */
export class MockDataSource implements DataSource {
  private readonly runs: DashboardRun[];
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(runs: DashboardRun[] = mockRuns()) {
    this.runs = runs.map((run) => ({ ...run }));
  }

  private snapshot(): DashboardState {
    return { runs: this.runs.map((run) => ({ ...run })), graph: [] };
  }

  async getState(): Promise<DashboardState> {
    return this.snapshot();
  }

  subscribe(handlers: DataSourceHandlers): () => void {
    handlers.onStatus("live");
    handlers.onState(this.snapshot());
    let iteration = 4;
    this.timer = setInterval(() => {
      const running = this.runs.find((run) => run.status === "running");
      if (running === undefined) {
        return;
      }
      running.iteration = iteration++;
      const message = `Iteration ${String(running.iteration)} started`;
      running.events = [
        ...running.events,
        {
          type: "iteration_started",
          iteration: running.iteration,
          timestamp: new Date().toISOString(),
          message,
        } satisfies StreamEvent,
      ];
      handlers.onState(this.snapshot());
    }, 4000);
    return () => {
      if (this.timer !== null) {
        clearInterval(this.timer);
      }
      this.timer = null;
    };
  }

  async rerun(): Promise<void> {
    throw new Error("Rerunning a step requires a live dashboard.");
  }

  async getProjectConfig(): Promise<ProjectConfig> {
    return {};
  }

  async getIssues(): Promise<IssuesResult> {
    return { tracker: "github-issues", issues: mockIssues() };
  }

  async getWorkGraph(): Promise<WorkGraphResult> {
    return { graph: { version: 1, revision: 0, nodes: [] } };
  }

  async editHistory(): Promise<OrchestrationHistory> {
    throw new Error("Editing history requires a live dashboard.");
  }

  async abort(runId: string): Promise<void> {
    const run = this.runs.find((candidate) => candidate.runId === runId);
    if (run !== undefined) {
      run.status = "aborted";
      run.finishedAt = new Date().toISOString();
    }
  }
}

/** Data source backed by the local Sandcastle dashboard server. */
export class RealDataSource implements DataSource {
  private readonly cwd: string;

  constructor(cwd = "") {
    this.cwd = cwd;
  }

  private withCwd(url: string): string {
    if (this.cwd === "") {
      return url;
    }
    const separator = url.includes("?") ? "&" : "?";
    return `${url}${separator}cwd=${encodeURIComponent(this.cwd)}`;
  }

  private async request(
    path: `/api/${string}`,
    init: RequestInit,
    failure: (status: number) => string,
  ): Promise<Response> {
    const response = await fetch(this.withCwd(dashboardApi(path)), init);
    if (!response.ok) {
      throw new Error(await messageFrom(response, failure(response.status)));
    }
    return response;
  }

  async getState(): Promise<DashboardState> {
    const response = await fetch(this.withCwd(dashboardApi("/api/state")));
    if (!response.ok) {
      throw new Error(`Failed to load state: ${String(response.status)}`);
    }
    return readJson(response, isDashboardState);
  }

  async getProjectConfig(signal: AbortSignal): Promise<ProjectConfig> {
    const response = await this.request(
      "/api/config",
      { signal },
      () => "Could not load project settings.",
    );
    return readJson(response, isProjectConfig);
  }

  async getIssues(signal: AbortSignal): Promise<IssuesResult> {
    const response = await this.request(
      "/api/issues",
      { signal },
      () => "Could not load the project's issues.",
    );
    return readJson(response, isIssuesResult);
  }

  async getWorkGraph(signal: AbortSignal): Promise<WorkGraphResult> {
    const response = await this.request(
      "/api/work-graph",
      { signal },
      () => "Could not load the work graph.",
    );
    return readJson(response, isWorkGraphResult);
  }

  subscribe(handlers: DataSourceHandlers): () => void {
    handlers.onStatus("connecting");
    const url = this.withCwd(dashboardApi("/api/events"));
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let reconnecting = false;
    const refreshState = (): void => {
      void this.getState()
        .then((state) => {
          handlers.onState(state);
          return undefined;
        })
        .catch(() => {
          handlers.onStatus("error");
        });
    };
    const connect = (): void => {
      source = new EventSource(url);
      source.addEventListener("open", () => {
        handlers.onStatus("live");
        if (reconnecting) {
          refreshState();
        }
        reconnecting = false;
      });
      source.addEventListener("error", () => {
        reconnecting = true;
        handlers.onStatus("reconnecting");
        // EventSource reconnects after a dropped socket. An HTTP failure such
        // as a 503 while Kiln restarts closes it permanently.
        if (source.readyState === EventSource.CLOSED) {
          retry = setTimeout(connect, 2000);
        }
      });
      source.addEventListener("message", refreshState);
    };
    connect();
    return () => {
      clearTimeout(retry);
      source.close();
    };
  }

  async editHistory(
    id: string,
    edit: OrchestrationHistoryEdit,
  ): Promise<OrchestrationHistory> {
    const response = await this.request(
      `/api/orchestrations/${encodeURIComponent(id)}/history`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(edit),
      },
      (status) => `Unable to update orchestration (HTTP ${String(status)}).`,
    );
    return readJson(response, isOrchestrationHistory);
  }

  async rerun(runId: string): Promise<void> {
    await this.request(
      `/api/runs/${encodeURIComponent(runId)}/rerun`,
      { method: "POST" },
      (status) => `Could not rerun step (HTTP ${String(status)}).`,
    );
  }

  async abort(runId: string): Promise<void> {
    await fetch(
      this.withCwd(
        dashboardApi(`/api/runs/${encodeURIComponent(runId)}/abort`),
      ),
      { method: "POST" },
    );
  }
}

/** Pick the source: `?mock` for fixture-driven development, otherwise the live backend. */
export const createDataSource = (cwd = ""): DataSource =>
  new URLSearchParams(globalThis.location.search).has("mock")
    ? new MockDataSource()
    : new RealDataSource(cwd);
