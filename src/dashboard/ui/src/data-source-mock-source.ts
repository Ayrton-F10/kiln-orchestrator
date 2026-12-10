/**
 * The in-memory data source used by `?mock` and component tests. It simulates
 * SSE updates on a timer so the UI can be developed without a server.
 */

import type { DataSource, DataSourceHandlers } from "./data-source-contract.js";
import { mockIssues, mockRuns } from "./data-source-mock.js";
import type {
  DashboardRun,
  DashboardState,
  IssuesResult,
  JobView,
  OrchestrationHistory,
  ProjectConfig,
  PublishWorkGraphResult,
  StreamEvent,
  WorkGraphResult,
} from "./types.js";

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
    return {
      tracker: "github-issues",
      issues: mockIssues(),
      canPublish: false,
    };
  }

  async getWorkGraph(): Promise<WorkGraphResult> {
    return { graph: { version: 1, revision: 0, nodes: [] } };
  }

  async publishWorkGraph(): Promise<PublishWorkGraphResult> {
    throw new Error("Publishing sub-issues requires a live dashboard.");
  }

  async editHistory(): Promise<OrchestrationHistory> {
    throw new Error("Editing history requires a live dashboard.");
  }

  async getJob(): Promise<JobView | undefined> {
    return undefined;
  }

  async abort(runId: string): Promise<void> {
    const run = this.runs.find((candidate) => candidate.runId === runId);
    if (run !== undefined) {
      run.status = "aborted";
      run.finishedAt = new Date().toISOString();
    }
  }
}
