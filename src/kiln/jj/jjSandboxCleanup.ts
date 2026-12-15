import { Effect } from "effect";
import { jjWorkspaceManagerService } from "./JjWorkspaceManager.js";
import type { JjCommandRunnerOption } from "./JjWorkspaceManager.js";
import type { JjWorkspace } from "./jjWorkspaceTypes.js";

export interface StartFailureWorkspaceCleanup {
  /** Whether the failed call created the workspace. */
  readonly createdByCall: boolean;
  readonly hostRepoDir: string;
  readonly workspace: JjWorkspace;
  readonly jjCommandRunner?: JjCommandRunnerOption;
}

/**
 * Forget a workspace left by a failed sandbox start when this call created it.
 * A cleanup failure is written to stderr and does not replace the start error.
 */
export const forgetWorkspaceAfterStartFailure = (
  cleanup: StartFailureWorkspaceCleanup,
): Effect.Effect<void> =>
  cleanup.createdByCall
    ? jjWorkspaceManagerService(cleanup.jjCommandRunner)
        .forgetWorkspace(cleanup.hostRepoDir, cleanup.workspace)
        .pipe(
          Effect.catchAll((error) =>
            Effect.sync(() => {
              process.stderr.write(
                `Could not forget jj workspace ${cleanup.workspace.name}: ${error.message}\n`,
              );
            }),
          ),
        )
    : Effect.void;
