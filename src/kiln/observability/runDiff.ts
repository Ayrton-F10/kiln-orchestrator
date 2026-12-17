import { Effect, Runtime } from "effect";
import { hostGit } from "../adapters/hostGit.js";

import { jjCommandRunnerService } from "../jj/service.js";
import type { JjCommandRunnerOption } from "../jj/JjWorkspaceManager.js";

export const MAX_RUN_DIFF_BYTES = 1024 * 1024;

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
 * The core-side shape names the VCS and the working directory. The jj-specific
 * command runner lives on the Kiln side.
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
 * Returning `undefined` means this iteration has no diff to report.
 */
export type RunDiffCapture = (
  source: RunDiffSource,
  baseline: string,
) => Promise<CapturedRunDiff | undefined>;

export interface RunDiffMetadata {
  readonly status: CapturedRunDiff["status"];
  readonly version: string;
}

/**
 * A diff source with the jj-specific command runner it needs.
 */
export interface KilnRunDiffSource extends RunDiffSource {
  readonly jjCommandRunner?: JjCommandRunnerOption;
}

const classifyPatch = (patch: string): CapturedRunDiff => {
  if (Buffer.byteLength(patch) > MAX_RUN_DIFF_BYTES) {
    return { status: "too-large" };
  }
  return patch.length === 0 ? { status: "empty" } : { status: "ready", patch };
};

export const captureRunDiff = (
  source: KilnRunDiffSource,
  baseline: string,
): Effect.Effect<CapturedRunDiff> => {
  const command: Effect.Effect<string, { readonly message: string }> =
    source.vcs === "git"
      ? hostGit(
          [
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--no-color",
            "--src-prefix=a/",
            "--dst-prefix=b/",
            "--unified=3",
            "--find-renames",
            baseline,
            "HEAD",
            "--",
          ],
          source.cwd,
        )
      : jjCommandRunnerService(source.jjCommandRunner).run(
          ["diff", "--git", "--color=never", "--from", baseline, "--to", "@"],
          source.cwd,
        );
  return command.pipe(
    Effect.map(classifyPatch),
    // A capture failure is reported as too-large: the diff exists but cannot be
    // loaded, and the run must not fail because of it.
    Effect.catchAll(() => Effect.succeed({ status: "too-large" as const })),
  );
};

/**
 * Build the engine's promise-based capture from Kiln's Effect-based one. It
 * owns the jj command runner, so the core-side source can stay VCS-agnostic.
 */
export const createRunDiffCapture = (options?: {
  readonly jjCommandRunner?: JjCommandRunnerOption;
}): RunDiffCapture => {
  const runPromise = Runtime.runPromise(Runtime.defaultRuntime);
  return (source, baseline) =>
    runPromise(
      captureRunDiff(
        {
          ...source,
          jjCommandRunner: options?.jjCommandRunner,
        },
        baseline,
      ),
    );
};
