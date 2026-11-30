import { Effect } from "effect";
import { hostGit } from "./hostGit.js";
import { jjCommandRunnerService } from "./JjWorkspaceManager.js";
import type { JjCommandRunnerOption } from "./JjWorkspaceManager.js";

export const MAX_RUN_DIFF_BYTES = 1024 * 1024;

export type CapturedRunDiff =
  | { readonly status: "ready"; readonly patch: string }
  | { readonly status: "empty" | "too-large" };

export interface RunDiffMetadata {
  readonly status: CapturedRunDiff["status"];
  readonly version: string;
}

export type RunDiffObserver = (diff: CapturedRunDiff) => Promise<void>;

export interface RunDiffSource {
  readonly vcs: "git" | "jj";
  readonly cwd: string;
  readonly iterationBase: string;
  readonly jjCommandRunner?: JjCommandRunnerOption;
}

const classifyPatch = (patch: string): CapturedRunDiff => {
  if (Buffer.byteLength(patch) > MAX_RUN_DIFF_BYTES) {
    return { status: "too-large" };
  }
  return patch.length === 0 ? { status: "empty" } : { status: "ready", patch };
};

export const captureRunDiff = (source: RunDiffSource, baseline: string) => {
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
    Effect.catchAll((error) =>
      Effect.succeed(
        /maxBuffer|output exceeded/iu.test(error.message)
          ? { status: "too-large" as const }
          : undefined,
      ),
    ),
  );
};
