import type {
  ConnectionStatus,
  DashboardState,
  IssuesResult,
  JobView,
  OrchestrationHistory,
  OrchestrationHistoryEdit,
  ProjectConfig,
  PublishWorkGraphResult,
  WorkGraphResult,
} from "./types.js";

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
  /** Publish the draft sub-issues below one tracker issue. */
  readonly publishWorkGraph: (
    rootId: string,
    expectedRevision: number,
    signal: AbortSignal,
  ) => Promise<PublishWorkGraphResult>;
  /** Subscribe to live updates. Returns an unsubscribe function. */
  readonly subscribe: (handlers: DataSourceHandlers) => () => void;
  readonly abort: (runId: string) => Promise<void>;
  readonly rerun: (runId: string) => Promise<void>;
  readonly editHistory: (
    id: string,
    edit: OrchestrationHistoryEdit,
  ) => Promise<OrchestrationHistory>;
  /** The job behind one orchestration, with its attempts and incidents. */
  readonly getJob: (
    orchestrationId: string,
    signal: AbortSignal,
  ) => Promise<JobView | undefined>;
}
