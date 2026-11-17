import type { AgentStreamEvent } from "../AgentStreamEmitter.js";
import type {
  JjChangeInfo,
  JjCommandRunnerOption,
} from "../JjWorkspaceManager.js";
import type { LoggingOption, RunOptions, RunResult } from "../run.js";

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
        | "jj_updated";
      /** Run that produced this update. */
      readonly runId: string;
      /** jj workspace active when the update was emitted. */
      readonly workspaceName?: string;
      /** Agent iteration associated with the update. */
      readonly iteration?: number;
      /** Time the update was emitted. */
      readonly timestamp: Date;
      /** Current jj changes, when supplied by the update. */
      readonly changes?: readonly JjChangeInfo[];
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
  /** Most recently observed jj changes. */
  latestChanges: JjChangeInfo[];
  /** Recent agent stream events for this run. */
  readonly events: AgentStreamEvent[];
}

/** Controls and state returned by the local dashboard server. */
export interface SandcastleDashboard {
  /** Local URL serving the dashboard UI and API. */
  readonly url: string;
  /** Runs currently retained by the dashboard (default workspace). */
  readonly runs: Map<string, DashboardRun>;
  /** Known repository workspaces, keyed by absolute cwd. */
  readonly workspaces: Map<string, { readonly cwd: string; readonly label: string }>;
  /** Attach an existing run's agent stream to the dashboard. */
  readonly createLoggingBridge: (
    runId: string,
    label: string,
    workspaceName?: string,
  ) => LoggingOption;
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
  /** Port to listen on, or zero for an ephemeral port. */
  readonly port?: number;
  /** Host jj repository directory used for change inspection. */
  readonly cwd: string;
  /** Optional host jj command runner. */
  readonly jjCommandRunner?: JjCommandRunnerOption;
  /** Override automatic VCS detection for the host repository. */
  readonly vcs?: "git" | "jj";
}
