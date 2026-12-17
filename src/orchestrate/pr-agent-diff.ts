/**
 * Exporting the patch one PR-Agent review reads.
 *
 * Both VCS seams are already in the codebase; this module only decides what to
 * ask them for. No clean working tree is required either way.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { Effect } from "effect";

import { describeError, OrchestrateError } from "./config.js";
import type { PrAgentReviewRequest } from "./pr-agent-paths.js";
import { hostGit } from "../kiln/adapters/hostGit.js";

import { jjCommandRunnerService } from "../kiln/jj/service.js";

const diffError = (branch: string, error: unknown): OrchestrateError =>
  new OrchestrateError({
    message: `Could not diff ${branch}: ${describeError(error)}`,
  });

/** jj workspaces have no task branch checked out, so name the current rev. */
const jjBranchDiff = (
  request: PrAgentReviewRequest,
): Effect.Effect<string, OrchestrateError> =>
  jjCommandRunnerService()
    .run(
      [
        "diff",
        "--git",
        "--from",
        request.baseRef,
        "--to",
        request.reviewedRevision ?? "@",
      ],
      request.worktreePath,
    )
    .pipe(Effect.mapError((error) => diffError(request.branch, error)));

/** Export the branch diff via the existing VCS seams. */
export const exportDiff = (
  request: PrAgentReviewRequest,
  patchPath: string,
): Effect.Effect<string, OrchestrateError> =>
  Effect.gen(function* () {
    const diff =
      request.vcs === "git"
        ? yield* hostGit(
            // `--no-ext-diff` outranks the hardened empty `diff.external`
            // (which git would otherwise try to execute) and any external
            // driver the repository configures. `--no-textconv` keeps
            // review patches to the bytes actually committed.
            [
              "diff",
              "--no-ext-diff",
              "--no-textconv",
              `${request.baseRef}...${request.branch}`,
            ],
            request.worktreePath,
          ).pipe(Effect.mapError((error) => diffError(request.branch, error)))
        : yield* jjBranchDiff(request);
    yield* Effect.tryPromise({
      try: () =>
        mkdir(dirname(patchPath), { recursive: true }).then(() =>
          writeFile(patchPath, diff, "utf8"),
        ),
      catch: (error) =>
        new OrchestrateError({
          message: `Could not write diff ${patchPath}: ${describeError(error)}`,
        }),
    });
    return diff;
  });
