import type { VcsChange, WorkspaceInfo } from "./types.js";

/**
 * A run's diff, as captured at an iteration boundary.
 *
 * `ready` carries the patch. `empty` and `too-large` deliberately do not: an
 * empty run has nothing to show, and a patch over the capture limit must not
 * be loaded into memory.
 */
export type CapturedRunDiff =
  | { readonly status: "ready"; readonly patch: string }
  | { readonly status: "empty" | "too-large" };

/**
 * Where to capture a run's diff from.
 *
 * This is the core-side shape: it names the VCS and the working directory, but
 * carries no VCS-specific command runner. A VCS module may extend it with the
 * details it needs.
 */
export interface RunDiffSource {
  /** Version control system the run uses. */
  readonly vcs: "git" | "jj";
  /** Working directory the diff is captured from. */
  readonly cwd: string;
  /** Revision the run started from. */
  readonly iterationBase: string;
}

/** A run's agent started an iteration. */
export interface IterationStartedEvent {
  readonly type: "iteration_started";
  /** 1-based iteration number. */
  readonly iteration: number;
}

/** A run's agent finished an iteration. */
export interface IterationCompletedEvent {
  readonly type: "iteration_completed";
  /** 1-based iteration number. */
  readonly iteration: number;
  /** Changes the iteration produced, when the VCS reports them. */
  readonly changes?: readonly VcsChange[];
  /** Name of the workspace the iteration ran in, when known. */
  readonly workspaceName?: string;
}

export type IterationEvent = IterationStartedEvent | IterationCompletedEvent;

/** Receives a run's captured diff. */
export type RunDiffObserver = (diff: CapturedRunDiff) => Promise<void>;

/**
 * Observes a run's lifecycle without the core knowing which VCS or dashboard
 * is behind it.
 *
 * Every method is optional, and a throwing observer never fails the run: its
 * failure is swallowed.
 */
export interface RunObserver {
  /** Stable identifier for this observer. */
  readonly id: string;
  /** Called once when a run's workspace is created. */
  readonly onWorkspaceCreated?: (
    workspace: WorkspaceInfo,
  ) => void | Promise<void>;
  /** Called before an iteration starts its agent work. */
  readonly onIterationStarted?: (
    event: IterationStartedEvent,
  ) => void | Promise<void>;
  /** Called after an iteration's agent work and lifecycle finish. */
  readonly onIterationCompleted?: (
    event: IterationCompletedEvent,
  ) => void | Promise<void>;
  /**
   * Capture the diff for an iteration, starting from `baseline`.
   *
   * The first observer that implements this method supplies the run's diff.
   * Returning `undefined` means this iteration has no diff to report.
   */
  readonly captureDiff?: (
    source: RunDiffSource,
    baseline: string,
  ) => CapturedRunDiff | undefined | Promise<CapturedRunDiff | undefined>;
  /** Called with the diff captured by `captureDiff`. */
  readonly onRunDiff?: (diff: CapturedRunDiff) => void | Promise<void>;
}
