import { Effect, Runtime } from "effect";
import { hostGit } from "../../hostGit.js";
import { jjCommandRunnerService } from "../../JjWorkspaceManager.js";
import type { JjCommandRunnerOption } from "../../JjWorkspaceManager.js";
import type {
  CapturedRunDiff,
  RunDiffSource,
  RunObserver,
} from "../../extensions/RunObserver.js";

export const MAX_RUN_DIFF_BYTES = 1024 * 1024;

export interface RunDiffMetadata {
  readonly status: CapturedRunDiff["status"];
  readonly version: string;
}

/**
 * A diff source with the jj-specific command runner it needs.
 *
 * The core-side `RunDiffSource` carries no VCS-specific runner; it lives here,
 * on the Kiln side, so no jj type reaches a core type.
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

/** The observer contract is promise-based; the capture itself stays an Effect. */
const runPromise = Runtime.runPromise(Runtime.defaultRuntime);

/**
 * The Kiln capture observer. It owns the jj command runner, so the core-side
 * source can stay VCS-agnostic.
 */
export const createRunDiffObserver = (options?: {
  readonly id?: string;
  readonly jjCommandRunner?: JjCommandRunnerOption;
}): RunObserver => ({
  id: options?.id ?? "kiln-run-diff",
  captureDiff: (source, baseline) =>
    runPromise(
      captureRunDiff(
        {
          ...source,
          jjCommandRunner: options?.jjCommandRunner,
        },
        baseline,
      ),
    ),
});
