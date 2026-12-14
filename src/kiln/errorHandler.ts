import { Effect } from "effect";
import { Display } from "./display/Display.js";

/** A tagged error that the CLI can turn into a readable message. */
interface FriendlyError {
  readonly _tag: string;
  readonly message: string;
  readonly command?: string;
}

const FRIENDLY_TAGS = new Set<string>([
  "ExecError",
  "ExecHostError",
  "CopyError",
  "DockerError",
  "PodmanError",
  "SyncError",
  "SyncOutPathError",
  "WorktreeError",
  "PromptError",
  "AgentError",
  "ConfigDirError",
  "InitError",
  "AgentIdleTimeoutError",
  "WorktreeTimeoutError",
  "ContainerStartTimeoutError",
  "CopyToWorktreeTimeoutError",
  "CopyToWorktreeError",
  "SyncInTimeoutError",
  "HookTimeoutError",
  "GitSetupTimeoutError",
  "PromptExpansionTimeoutError",
  "CommitCollectionTimeoutError",
  "MergeToHostTimeoutError",
  "SessionCaptureError",
  "CwdError",
  "ImageNotFoundError",
]);

const isFriendlyError = (error: unknown): error is FriendlyError =>
  typeof error === "object" &&
  error !== null &&
  "_tag" in error &&
  typeof error._tag === "string" &&
  FRIENDLY_TAGS.has(error._tag) &&
  "message" in error &&
  typeof error.message === "string";

const formatErrorMessage = (error: FriendlyError): string => {
  switch (error._tag) {
    case "ExecError": {
      return `Command failed in sandbox (${error.command ?? ""}): ${error.message}`;
    }
    case "ExecHostError": {
      return `Command failed on host (${error.command ?? ""}): ${error.message}`;
    }
    case "CopyError": {
      return `File copy failed: ${error.message}`;
    }
    case "DockerError": {
      return `Docker operation failed: ${error.message}. Is Docker running?`;
    }
    case "PodmanError": {
      return `Podman operation failed: ${error.message}. Is Podman running?`;
    }
    case "SyncError": {
      return `Git sync failed: ${error.message}`;
    }
    case "WorktreeError": {
      return `Git worktree operation failed: ${error.message}`;
    }
    case "PromptError": {
      return `Failed to resolve prompt: ${error.message}`;
    }
    case "AgentError": {
      return `Agent invocation failed: ${error.message}`;
    }
    default: {
      return error.message;
    }
  }
};

const showErrorAndExit = (error: FriendlyError) =>
  Effect.gen(function* () {
    const d = yield* Display;
    yield* d.status(formatErrorMessage(error), "error");
    yield* Effect.sync((): void => {
      process.exit(1);
    });
  }).pipe(Effect.andThen(Effect.never));

/**
 * Wraps an effect so that any friendly tagged error is shown via the Display
 * service as an error status, then exits with code 1. Other errors pass
 * through unchanged.
 */
export const withFriendlyErrors = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R | Display> =>
  Effect.catchAll(effect, (error) =>
    isFriendlyError(error) ? showErrorAndExit(error) : Effect.fail(error),
  );
