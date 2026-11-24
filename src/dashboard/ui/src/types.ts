export type RunStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "aborted";

/** The structural stage a run occupies inside an orchestration. */
export type PhaseKind =
  | "planner"
  | "implementer"
  | "reviewer"
  | "fixer"
  | "re-reviewer"
  | "merger";

/** Orchestration identity threaded onto every run that orchestration produces. */
export interface RunMeta {
  readonly orchestrationId: string;
  readonly orchestrationName: string;
  readonly phase: PhaseKind;
  readonly taskKey?: string;
  readonly taskTitle?: string;
  readonly wave?: number;
  readonly taskIndex?: number;
}

/** One deliverable as the planner declared it. */
export interface OrchestrationPlanTask {
  readonly key: string;
  readonly title: string;
  readonly body: string;
  readonly branch: string;
  readonly acceptance: readonly string[];
  readonly dependsOn: readonly string[];
  readonly index: number;
  readonly wave: number;
  blocked?: boolean;
}

/** The shape of one orchestration, declared once planning finishes. */
export interface OrchestrationPlan {
  readonly orchestrationId: string;
  readonly name: string;
  readonly createdAt: string;
  readonly globalPhases: readonly PhaseKind[];
  readonly taskPhases: readonly PhaseKind[];
  readonly tasks: readonly OrchestrationPlanTask[];
}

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
  readonly line?: string;
}

/** Mirrors the backend DashboardRun (dates serialized as ISO strings). */
export interface DashboardRun {
  readonly runId: string;
  readonly label: string;
  readonly workspaceName?: string;
  readonly vcs?: "git" | "jj";
  readonly issueRef?: string;
  readonly issue?: Issue;
  readonly reportPath?: string;
  readonly partial?: boolean;
  readonly error?: string;
  readonly meta?: RunMeta;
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
  readonly plans?: OrchestrationPlan[];
  readonly graph?: Change[];
}

export type ConnectionStatus = "connecting" | "live" | "reconnecting" | "error";

export interface AppState {
  runs: DashboardRun[];
  plans: OrchestrationPlan[];
  selectedRunId: string | null;
  theme: "light" | "dark";
  connectionStatus: ConnectionStatus;
  loading: boolean;
  error: string | null;
}
