export type RunStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "aborted";

export interface Issue {
  readonly number: number;
  readonly title: string;
  readonly body?: string;
  readonly url: string;
  readonly state: "open" | "closed";
}

export interface Change {
  readonly changeId: string;
  readonly commitId: string;
  readonly description?: string;
  readonly empty?: boolean;
  readonly conflict?: boolean;
  readonly workspaceName?: string;
}

export interface StreamEvent {
  readonly type: string;
  readonly iteration: number;
  readonly timestamp: string;
  readonly message?: string;
  readonly name?: string;
  readonly formattedArgs?: string;
}

/** Mirrors the backend DashboardRun (dates serialized as ISO strings). */
export interface DashboardRun {
  readonly runId: string;
  readonly label: string;
  readonly workspaceName?: string;
  readonly vcs?: "git" | "jj";
  readonly issueRef?: string;
  readonly issue?: Issue;
  status: RunStatus;
  iteration: number;
  readonly startedAt: string;
  finishedAt?: string;
  readonly latestChanges: Change[];
  events: StreamEvent[];
}

export interface DashboardState {
  readonly cwd?: string;
  readonly runs: DashboardRun[];
  readonly graph?: Change[];
}

export type ConnectionStatus = "connecting" | "live" | "reconnecting" | "error";

export interface AppState {
  runs: DashboardRun[];
  selectedRunId: string | null;
  theme: "light" | "dark";
  connectionStatus: ConnectionStatus;
  loading: boolean;
  error: string | null;
}
