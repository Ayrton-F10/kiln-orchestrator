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

/** User-managed history metadata. Lifecycle status comes from the orchestration. */
export interface OrchestrationHistory {
  readonly orchestrationId: string;
  readonly tags: readonly string[];
  readonly archived: boolean;
}

export type OrchestrationHistoryEdit =
  | { readonly action: "add-tag" | "remove-tag"; readonly tag: string }
  | { readonly action: "set-archived"; readonly archived: boolean };

/** Recorded by the scheduler after a deliverable settles. */
export interface OrchestrationTaskOutcome {
  readonly status: "completed" | "failed" | "blocked";
  readonly review:
    | "approved"
    | "changes requested"
    | "skipped"
    | "not reviewed";
  readonly noChanges?: boolean;
  readonly detail?: string;
}

export interface OrchestrationOutcome {
  readonly status: "completed" | "failed" | "aborted";
  readonly finishedAt: string;
  readonly detail?: string;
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
  outcome?: OrchestrationTaskOutcome;
}

/** The shape of one orchestration, declared once planning finishes. */
export interface OrchestrationPlan {
  readonly orchestrationId: string;
  readonly displayId?: string;
  readonly name: string;
  readonly issueRef?: string;
  readonly issue?: Issue;
  readonly createdAt: string;
  readonly globalPhases: readonly PhaseKind[];
  readonly taskPhases: readonly PhaseKind[];
  readonly tasks: readonly OrchestrationPlanTask[];
  outcome?: OrchestrationOutcome;
}

export interface Issue {
  readonly number: number;
  readonly title: string;
  readonly body?: string;
  readonly url: string;
  readonly state: "open" | "closed";
}

/** One issue as the project's tracker lists it. */
export interface ListedIssue {
  readonly ref: string;
  readonly title: string;
  readonly body?: string;
  readonly url: string;
  readonly state: "open" | "closed";
  readonly labels: readonly string[];
  readonly updatedAt?: string;
}

/** What `GET /api/issues` returns for one workspace. */
export interface IssuesResult {
  readonly tracker: string | null;
  readonly issues: readonly ListedIssue[];
  /** Whether the tracker can publish draft sub-issues. */
  readonly canPublish?: boolean;
  readonly error?: string;
}

/** One issue or sub-issue in the local work graph. */
export interface WorkGraphNode {
  readonly id: string;
  readonly issueRef?: string;
  readonly parentId?: string;
  readonly contentSource: "tracker" | "local";
  readonly title: string;
  readonly body?: string;
  readonly acceptance: readonly string[];
  readonly dependsOn: readonly string[];
  readonly branch?: string;
}

/** The durable decomposition of issues into sub-issues and their edges. */
export interface WorkGraph {
  readonly version: 1;
  readonly revision: number;
  readonly nodes: readonly WorkGraphNode[];
}

/** What `GET /api/work-graph` returns for one workspace. */
export interface WorkGraphResult {
  readonly graph: WorkGraph;
  readonly error?: string;
}

export type PublishNodeStatus =
  | "published"
  | "already-linked"
  | "skipped"
  | "failed";

/** What happened to one node while publishing its drafts. */
export interface PublishNodeResult {
  readonly id: string;
  readonly title: string;
  readonly status: PublishNodeStatus;
  readonly issueRef?: string;
  readonly url?: string;
  readonly error?: string;
}

/** What `POST /api/work-graph/publish` returns. */
export interface PublishWorkGraphResult {
  readonly graph: WorkGraph;
  readonly results: readonly PublishNodeResult[];
}

/** Project settings the dashboard can show. */
export interface ProjectConfig {
  readonly projectCode?: string;
  readonly agent?: string;
  readonly model?: string;
  readonly sandboxProvider?: string;
  readonly reviewAgent?: string;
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
  readonly displayId?: string;
  readonly orchestrationDisplayId?: string;
  readonly label: string;
  readonly workspaceName?: string;
  readonly vcs?: "git" | "jj";
  readonly issueRef?: string;
  readonly issue?: Issue;
  readonly reportPath?: string;
  readonly partial?: boolean;
  readonly error?: string;
  readonly canRerun?: boolean;
  readonly meta?: RunMeta;
  status: RunStatus;
  iteration: number;
  readonly startedAt: string;
  finishedAt?: string;
  readonly latestChanges: Change[];
  readonly recordedDiff?: {
    readonly status: "ready" | "empty" | "too-large";
    readonly version: string;
  };
  events: StreamEvent[];
}

export interface DashboardState {
  readonly cwd?: string;
  readonly runs: DashboardRun[];
  readonly plans?: OrchestrationPlan[];
  readonly orchestrationHistory?: OrchestrationHistory[];
  readonly graph?: Change[];
  /** A state read/write problem the server wants the user to see. */
  readonly stateError?: string;
}

/** One supervisor attempt at a job, as the run detail shows it. */
export interface JobAttempt {
  readonly attempt: number;
  readonly status: string;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly error?: string;
}

/** One supervisor case attached to a job, as the run detail shows it. */
export interface JobIncident {
  readonly id: string;
  readonly kind: string;
  readonly status: string;
  readonly detail?: string;
  readonly createdAt: string;
}

/** The job behind one orchestration, with its attempts and incidents. */
export interface JobView {
  readonly job: {
    readonly id: string;
    readonly status: string;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly maxAttempts: number;
  };
  readonly attempts: readonly JobAttempt[];
  readonly incidents: readonly JobIncident[];
}

export type ConnectionStatus = "connecting" | "live" | "reconnecting" | "error";

export interface AppState {
  runs: DashboardRun[];
  plans: OrchestrationPlan[];
  orchestrationHistory: OrchestrationHistory[];
  selectedRunId: string | null;
  theme: "light" | "dark";
  connectionStatus: ConnectionStatus;
  loading: boolean;
  error: string | null;
  /** A recovered or unwritable dashboard state, shown as a warning banner. */
  stateError: string | null;
}
