import type { JjWorkspace } from "../jjWorkspaceTypes.js";
import type { AgentStreamEvent } from "../AgentStreamEmitter.js";
import type { JjCommandRunnerOption } from "../JjWorkspaceManager.js";
import type { LoggingOption, RunOptions, RunResult } from "../run.js";
import type { VcsChange } from "../extensions/types.js";
import type { RunDiffMetadata } from "../kiln/observability/runDiff.js";

/** Resolved issue metadata attached to a dashboard run. */
export interface Issue {
  /** Issue number. */
  readonly number: number;
  /** Issue title. */
  readonly title: string;
  /** Issue body/description. */
  readonly body?: string;
  /** Canonical URL. */
  readonly url: string;
  /** Issue state. */
  readonly state: "open" | "closed";
}

/** One issue as the project's tracker lists it. */
export interface ListedIssue {
  /** Canonical reference the dashboard joins on, such as "owner/repo#123". */
  readonly ref: string;
  /** Issue title. */
  readonly title: string;
  /** Issue body, when the tracker returns one. */
  readonly body?: string;
  /** Canonical URL. */
  readonly url: string;
  /** Issue state. */
  readonly state: "open" | "closed";
  /** Label names carried by the issue. */
  readonly labels: readonly string[];
  /** When the tracker last updated the issue, when it reports one. */
  readonly updatedAt?: string;
}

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
  /** ID shared by every phase of one orchestration. */
  readonly orchestrationId: string;
  /** Human-readable orchestration name shown on the parent row. */
  readonly orchestrationName: string;
  /** Which structural phase this run executes. */
  readonly phase: PhaseKind;
  /** Deliverable key, for per-task phases. */
  readonly taskKey?: string;
  /** Deliverable title, for per-task phases. */
  readonly taskTitle?: string;
  /** 1-based wave the scheduler placed the deliverable in. */
  readonly wave?: number;
  /** 1-based position of the deliverable in the plan. */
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
  readonly reviewedRevision?: string;
  readonly detail?: string;
}

export interface OrchestrationOutcome {
  readonly status: "completed" | "failed" | "aborted";
  readonly finishedAt: string;
  readonly detail?: string;
}

/** One deliverable as the planner declared it. */
export interface OrchestrationPlanTask {
  /** Stable key used in run IDs and branches. */
  readonly key: string;
  /** Human-readable deliverable title. */
  readonly title: string;
  /** The brief handed to the implementer. */
  readonly body: string;
  /** Branch or bookmark the deliverable is built on. */
  readonly branch: string;
  /** Acceptance criteria copied from the plan. */
  readonly acceptance: readonly string[];
  /** Keys this deliverable waits for. */
  readonly dependsOn: readonly string[];
  /** 1-based position in the plan. */
  readonly index: number;
  /** 1-based wave the scheduler placed it in. */
  readonly wave: number;
  /** Set once a dependency fails before the deliverable starts. */
  blocked?: boolean;
  outcome?: OrchestrationTaskOutcome;
}

/** The shape of one orchestration, declared once planning finishes. */
export interface OrchestrationPlan {
  /** ID shared with every run in this orchestration. */
  readonly orchestrationId: string;
  /** Human-readable name from the CLI or task file. */
  readonly name: string;
  /** Optional issue this orchestration implements (e.g. "owner/repo#123"). */
  readonly issueRef?: string;
  /** Resolved issue metadata when the project's tracker can read the ref. */
  readonly issue?: Issue;
  /** When the plan was declared, as an ISO string. */
  readonly createdAt: string;
  /** Orchestration-wide phases, in display order. */
  readonly globalPhases: readonly PhaseKind[];
  /** Per-task phases declared before work starts. */
  readonly taskPhases: readonly PhaseKind[];
  /** Deliverables in plan order. */
  readonly tasks: readonly OrchestrationPlanTask[];
  outcome?: OrchestrationOutcome;
  /** @internal Deliverables already integrated by a successful merger. */
  integratedTasks?: readonly string[];
}

/** An agent stream or lifecycle update published to dashboard subscribers. */
export type DashboardEvent =
  | {
      /** Agent stream event discriminator. */
      readonly type: "agent";
      /** Run that produced this event. */
      readonly runId: string;
      /** jj workspace active when the event was emitted. */
      readonly workspaceName?: string;
      /** Original agent stream payload. */
      readonly event: AgentStreamEvent;
      /** Time the event was emitted. */
      readonly timestamp: Date;
    }
  | {
      /** Lifecycle or jj update kind. */
      readonly type:
        | "run_started"
        | "iteration_started"
        | "iteration_completed"
        | "run_completed"
        | "run_failed"
        | "run_aborted"
        | "run_diff_updated"
        | "jj_updated"
        | "plan_declared"
        | "task_blocked"
        | "task_finished"
        | "work_graph_updated"
        | "orchestration_started"
        | "orchestration_finished"
        | "orchestration_history_updated";
      /** Run that produced this update. */
      readonly runId: string;
      /** jj workspace active when the update was emitted. */
      readonly workspaceName?: string;
      /** Agent iteration associated with the update. */
      readonly iteration?: number;
      /** Time the update was emitted. */
      readonly timestamp: Date;
      /** Current changes, when supplied by the update. */
      readonly changes?: readonly VcsChange[];
      /** Failure message for a failed run. */
      readonly error?: string;
    };

/** Mutable state retained for one tracked run. */
export interface DashboardRun {
  /** Unique run identifier used by the dashboard API. */
  readonly runId: string;
  /** Human-readable name shown in the run switcher. */
  readonly label: string;
  /** jj workspace name, when the run uses an isolated jj workspace. */
  workspaceName?: string;
  /** VCS used by the run's repository. */
  vcs?: "git" | "jj";
  /** Issue reference (e.g. "owner/repo#123" or URL) attached to this run. */
  issueRef?: string;
  /** Resolved issue metadata, when an issue tracker is configured. */
  issue?: Issue;
  /** Path to the persisted PR-Agent review report, when this is a review run. */
  reportPath?: string;
  /** Failure message when the run ended in `failed`, when known. */
  error?: string;
  /** Whether the review saw only part of the diff. */
  partial?: boolean;
  /** @internal Data needed to reopen a failed deliverable phase. */
  checkpoint?: {
    readonly workspace?: JjWorkspace;
    readonly baseRef?: string;
    readonly feedback?: string;
  };
  /** Orchestration identity, when this run is one phase of an orchestration. */
  meta?: RunMeta;
  /** Current lifecycle state of the run. */
  status: "queued" | "running" | "completed" | "failed" | "aborted";
  /** Most recent agent iteration. */
  iteration: number;
  /** Time the run was registered. */
  readonly startedAt: Date;
  /** Time the run finished, when terminal. */
  finishedAt?: Date;
  /** Controller used by the dashboard abort endpoint. */
  readonly abortController: AbortController;
  /** Most recently observed changes. */
  latestChanges: VcsChange[];
  /** Metadata for the cumulative patch recorded for this run. */
  recordedDiff?: RunDiffMetadata;
  /** Recent agent stream events for this run. */
  readonly events: AgentStreamEvent[];
}

/** Controls and state returned by the local dashboard server. */
export interface SandcastleDashboard {
  /** Local URL serving the dashboard UI and API. */
  readonly url: string;
  /** Runs currently retained by the dashboard (default workspace). */
  readonly runs: Map<string, DashboardRun>;
  /** Orchestration plans declared in the default workspace. */
  readonly plans: Map<string, OrchestrationPlan>;
  /** Known repository workspaces, keyed by absolute cwd. */
  readonly workspaces: Map<
    string,
    { readonly cwd: string; readonly label: string }
  >;
  /** Attach an orchestration phase's agent stream to the dashboard. */
  readonly createLoggingBridge: (
    runId: string,
    label: string,
    meta: RunMeta,
  ) => LoggingOption;
  /** Attach a standalone (non-orchestration) run's agent stream to the dashboard. */
  readonly createStandaloneBridge: (
    runId: string,
    label: string,
  ) => LoggingOption;
  /** Declare the structural shape of an orchestration so the UI can render it. */
  readonly declarePlan: (plan: OrchestrationPlan) => void;
  /** Mark one plan task as blocked because a dependency failed. */
  readonly blockTask: (orchestrationId: string, taskKey: string) => void;
  /** Run an agent while tracking its stream and jj state. Resolves the workspace from options.cwd. */
  readonly trackRun: (
    options: RunOptions,
    label?: string,
  ) => Promise<RunResult>;
  /** Publish an externally produced dashboard event. */
  readonly publish: (event: DashboardEvent) => void;
  /** Register a repository directory as a workspace. */
  readonly addWorkspace: (cwd: string) => Promise<void>;
  /** Remove a workspace (the default workspace cannot be removed). Returns true if removed. */
  readonly removeWorkspace: (cwd: string) => Promise<boolean>;
  /** Close the HTTP server and connected event streams. */
  readonly close: () => Promise<void>;
}

/** Options for starting a local dashboard server. */
export interface DashboardStartOptions {
  /** Enable the local dsh dashboard bridge with this server-only token. */
  readonly dshBridgeToken?: string;
  /** Port to listen on, or zero for an ephemeral port. */
  readonly port?: number;
  /** Host jj repository directory used for change inspection. */
  readonly cwd: string;
  /** Optional host jj command runner. */
  readonly jjCommandRunner?: JjCommandRunnerOption;
  /** Override automatic VCS detection for the host repository. */
  readonly vcs?: "git" | "jj";
}
