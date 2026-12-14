import { Effect } from "effect";
import { runHostGit } from "./engine/runtime.js";

const errorMessage = (cause: unknown): string => {
  if (cause instanceof Error) {
    return cause.message;
  }
  if (
    typeof cause === "object" &&
    cause !== null &&
    "message" in cause &&
    typeof cause.message === "string"
  ) {
    return cause.message;
  }
  return String(cause);
};

/** Hardened host git command, failing with a message-bearing error. */
export const hostGit = (
  args: readonly string[],
  cwd: string,
): Effect.Effect<
  string,
  { readonly _tag: "HostGitError"; readonly message: string }
> =>
  Effect.tryPromise({
    try: () => runHostGit(args, cwd),
    catch: (cause) => ({
      _tag: "HostGitError" as const,
      message: errorMessage(cause),
    }),
  });
