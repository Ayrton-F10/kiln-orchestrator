import type {
  ConnectionStatus,
  DashboardRun,
  DashboardState,
  StreamEvent,
} from "./types.js";

export interface DataSourceHandlers {
  readonly onState: (state: DashboardState) => void;
  readonly onStatus: (status: ConnectionStatus) => void;
}

/** The single seam between the UI and its data, mock or real. */
export interface DataSource {
  getState(): Promise<DashboardState>;
  /** Subscribe to live updates. Returns an unsubscribe function. */
  subscribe(handlers: DataSourceHandlers): () => void;
  abort(runId: string): Promise<void>;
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
    const response = await fetch(this.withCwd("/api/state"));
    if (!response.ok)
      throw new Error(`Failed to load state: ${String(response.status)}`);
    return (await response.json()) as DashboardState;
  }

  subscribe(handlers: DataSourceHandlers): () => void {
    handlers.onStatus("connecting");
    const source = new EventSource(this.withCwd("/api/events"));
    source.onopen = () => handlers.onStatus("live");
    source.onerror = () => handlers.onStatus("reconnecting");
    source.onmessage = () => {
      void this.getState()
        .then(handlers.onState)
        .catch(() => handlers.onStatus("error"));
    };
    return () => source.close();
  }

  async abort(runId: string): Promise<void> {
    await fetch(this.withCwd(`/api/runs/${encodeURIComponent(runId)}/abort`), {
      method: "POST",
    });
  }
}

/** Pick the source: `?mock` for fixture-driven development, otherwise the live backend. */
export const createDataSource = (cwd: string = ""): DataSource =>
  new URLSearchParams(window.location.search).has("mock")
    ? new MockDataSource()
    : new RealDataSource(cwd);
