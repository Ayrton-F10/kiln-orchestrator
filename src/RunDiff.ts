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

/** Receives a run's captured diff. */
export type RunDiffObserver = (diff: CapturedRunDiff) => Promise<void>;

/**
 * Captures an iteration's diff from `baseline`.
 *
 * The engine calls this once per iteration when a capture is configured.
 * Returning `undefined` means this iteration has no diff to report.
 */
export type RunDiffCapture = (
  source: RunDiffSource,
  baseline: string,
) => Promise<CapturedRunDiff | undefined>;
