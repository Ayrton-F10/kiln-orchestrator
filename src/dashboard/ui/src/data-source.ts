import { dashboardApi } from "./dashboard-url.js";
import type {
  ConnectionStatus,
  DashboardRun,
  DashboardState,
  OrchestrationHistory,
  OrchestrationHistoryEdit,
  StreamEvent,
} from "./types.js";

export interface DataSourceHandlers {
  readonly onState: (state: DashboardState) => void;
  readonly onStatus: (status: ConnectionStatus) => void;
}

export interface ProjectConfig {
  readonly projectCode?: string;
  readonly agent?: string;
  readonly model?: string;
  readonly sandboxProvider?: string;
  readonly reviewAgent?: string;
}

/** The single seam between the UI and its data, mock or real. */
export interface DataSource {
  getState(): Promise<DashboardState>;
  getProjectConfig(signal: AbortSignal): Promise<ProjectConfig>;
  /** Subscribe to live updates. Returns an unsubscribe function. */
  subscribe(handlers: DataSourceHandlers): () => void;
  abort(runId: string): Promise<void>;
  rerun(runId: string): Promise<void>;
  editHistory(
    id: string,
    edit: OrchestrationHistoryEdit,
  ): Promise<OrchestrationHistory>;
}

const event = (
  type: string,
  iteration: number,
  message: string,
): StreamEvent => ({
  type,
  iteration,
  timestamp: new Date().toISOString(),
  message,
});

/** Fixtures shaped exactly like the backend DashboardRun. */
export const mockRuns = (): DashboardRun[] => [
  {
    runId: "run-fix-login",
    label: "fix-login-bug",
    workspaceName: "fix-login-ws",
    vcs: "jj",
    issueRef: "owner/repo#101",
    issue: {
      number: 101,
      title: "Fix login redirect",
      url: "https://github.com/owner/repo/issues/101",
      state: "open",
    },
    status: "running",
    iteration: 3,
    startedAt: new Date(Date.now() - 8 * 60_000).toISOString(),
    latestChanges: [
      {
        changeId: "abc123",
        commitId: "abc123",
        description: "wip: auth guard",
      },
    ],
    events: [
      event("iteration_started", 3, "Iteration 3 started"),
      event("toolCall", 3, "Reading src/auth.ts"),
      event("text", 3, "Adjusting redirect logic"),
    ],
  },
  {
    runId: "run-add-tests",
    label: "add-tests",
    workspaceName: "add-tests-ws",
    vcs: "jj",
    issueRef: "owner/repo#102",
    issue: {
      number: 102,
      title: "Add integration tests",
      url: "https://github.com/owner/repo/issues/102",
      state: "open",
    },
    status: "completed",
    iteration: 2,
    startedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
    finishedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    latestChanges: [],
    events: [
      event("iteration_started", 1, "Iteration 1 started"),
      event("iteration_completed", 2, "All tests passing"),
    ],
  },
  {
    runId: "run-refactor-auth",
    label: "refactor-auth",
    workspaceName: "refactor-auth-ws",
    vcs: "git",
    status: "failed",
    iteration: 1,
    startedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    finishedAt: new Date(Date.now() - 18 * 60_000).toISOString(),
    latestChanges: [],
    events: [event("error", 1, "Type error in auth module")],
  },
  {
    runId: "run-docs",
    label: "update-docs",
    status: "queued",
    iteration: 0,
    startedAt: new Date().toISOString(),
    latestChanges: [],
    events: [],
  },
];

/** In-memory data source that simulates SSE updates on a timer. */
export class MockDataSource implements DataSource {
  private readonly runs: DashboardRun[];
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(runs: DashboardRun[] = mockRuns()) {
    this.runs = runs.map((run) => ({ ...run }));
  }

  async getState(): Promise<DashboardState> {
    return { runs: this.runs.map((run) => ({ ...run })), graph: [] };
  }

  subscribe(handlers: DataSourceHandlers): () => void {
    handlers.onStatus("live");
    handlers.onState({ runs: this.runs.map((run) => ({ ...run })), graph: [] });
    let iteration = 4;
    this.timer = setInterval(() => {
      const running = this.runs.find((run) => run.status === "running");
      if (running === undefined) return;
      running.iteration = iteration++;
      running.events = [
        ...running.events,
        event(
          "iteration_started",
          running.iteration,
          `Iteration ${String(running.iteration)} started`,
        ),
      ];
      handlers.onState({
        runs: this.runs.map((run) => ({ ...run })),
        graph: [],
      });
    }, 4000);
    return () => {
      if (this.timer !== null) clearInterval(this.timer);
      this.timer = null;
    };
  }

  async rerun(): Promise<void> {
    throw new Error("Rerunning a step requires a live dashboard.");
  }

  async getProjectConfig(): Promise<ProjectConfig> {
    return {};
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
  constructor(cwd: string = "") {
    this.cwd = cwd;
  }

  private withCwd(url: string): string {
    if (this.cwd === "") return url;
    const separator = url.includes("?") ? "&" : "?";
    return `${url}${separator}cwd=${encodeURIComponent(this.cwd)}`;
  }

  async getState(): Promise<DashboardState> {
    const response = await fetch(this.withCwd(dashboardApi("/api/state")));
    if (!response.ok)
      throw new Error(`Failed to load state: ${String(response.status)}`);
    return (await response.json()) as DashboardState;
  }

  async getProjectConfig(signal: AbortSignal): Promise<ProjectConfig> {
    const response = await fetch(this.withCwd(dashboardApi("/api/config")), {
      signal,
    });
    if (!response.ok) throw new Error("Could not load project settings.");
    return (await response.json()) as ProjectConfig;
  }

  subscribe(handlers: DataSourceHandlers): () => void {
    handlers.onStatus("connecting");
    const url = this.withCwd(dashboardApi("/api/events"));
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let reconnecting = false;
    const refreshState = (): void => {
      void this.getState()
        .then(handlers.onState)
        .catch(() => handlers.onStatus("error"));
    };
    const connect = (): void => {
      source = new EventSource(url);
      source.addEventListener("open", () => {
        handlers.onStatus("live");
        if (reconnecting) refreshState();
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
    const response = await fetch(
      this.withCwd(
        dashboardApi(`/api/orchestrations/${encodeURIComponent(id)}/history`),
      ),
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(edit),
      },
    );
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      throw new Error(
        body.error ??
          `Unable to update orchestration (HTTP ${response.status}).`,
      );
    }
    return (await response.json()) as OrchestrationHistory;
  }

  async rerun(runId: string): Promise<void> {
    const response = await fetch(
      this.withCwd(
        dashboardApi(`/api/runs/${encodeURIComponent(runId)}/rerun`),
      ),
      { method: "POST" },
    );
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      throw new Error(
        body.error ?? `Could not rerun step (HTTP ${response.status}).`,
      );
    }
  }

  async abort(runId: string): Promise<void> {
    await fetch(
      this.withCwd(
        dashboardApi(`/api/runs/${encodeURIComponent(runId)}/abort`),
      ),
      {
        method: "POST",
      },
    );
  }
}

/** Pick the source: `?mock` for fixture-driven development, otherwise the live backend. */
export const createDataSource = (cwd: string = ""): DataSource =>
  new URLSearchParams(window.location.search).has("mock")
    ? new MockDataSource()
    : new RealDataSource(cwd);
