import { Effect } from "effect";
import { hostGit as runHostGitEffect } from "../../hostGit.js";
import { errorMessage } from "../errorMessage.js";
import { HostGitError } from "../errors.js";

/** Hardened host git command, failing with a message-bearing error. */
export const hostGit = (
  args: readonly string[],
  cwd: string,
): Effect.Effect<string, HostGitError> =>
  runHostGitEffect(args, cwd).pipe(
    Effect.mapError(
      (cause) => new HostGitError({ message: errorMessage(cause) }),
    ),
  );
