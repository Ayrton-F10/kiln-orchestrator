import type { AgentStreamEvent } from "../AgentStreamEmitter.js";
import type {
  JjChangeInfo,
  JjCommandRunnerOption,
} from "../JjWorkspaceManager.js";
import type { LoggingOption, RunOptions, RunResult } from "../run.js";

export type DashboardEvent =
  | {
      readonly type: "agent";
      readonly runId: string;
      readonly workspaceName?: string;
      readonly event: AgentStreamEvent;
      readonly timestamp: Date;
    }
  | {
      readonly type:
        | "run_started"
        | "iteration_started"
        | "iteration_completed"
        | "run_completed"
        | "run_failed"
        | "jj_updated";
      readonly runId: string;
      readonly workspaceName?: string;
      readonly iteration?: number;
      readonly timestamp: Date;
      readonly changes?: readonly JjChangeInfo[];
      readonly error?: string;
    };

export interface DashboardRun {
  readonly runId: string;
  readonly label: string;
  workspaceName?: string;
  status: "queued" | "running" | "completed" | "failed" | "aborted";
  iteration: number;
  readonly startedAt: Date;
  readonly abortController: AbortController;
  latestChanges: JjChangeInfo[];
  readonly events: AgentStreamEvent[];
}

export interface SandcastleDashboard {
  readonly url: string;
  readonly runs: Map<string, DashboardRun>;
  readonly createLoggingBridge: (
    runId: string,
    label: string,
    workspaceName?: string,
  ) => LoggingOption;
  readonly trackRun: (
    options: RunOptions,
    label?: string,
  ) => Promise<RunResult>;
  readonly publish: (event: DashboardEvent) => void;
  readonly close: () => Promise<void>;
}

export interface DashboardStartOptions {
  readonly port?: number;
  readonly cwd: string;
  readonly jjCommandRunner?: JjCommandRunnerOption;
}
