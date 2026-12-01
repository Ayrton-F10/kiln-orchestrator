import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { join } from "node:path";
import { initializeWorkspace } from "../InitService.js";
import type { InitializeWorkspaceOptions } from "../InitService.js";
import { JjError } from "../JjWorkspaceManager.js";
import type { RouteContext } from "./route-types.js";

/**
 * The dashboard's implicit `kiln init`: a workspace that has no
 * `.sandcastle/config.json` gets one before it is opened or orchestrated.
 */
export const ensureInitialized = (
  cwd: string,
  options: InitializeWorkspaceOptions = {},
): Effect.Effect<void, JjError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const initialized = yield* fs
      .exists(join(cwd, ".sandcastle", "config.json"))
      .pipe(Effect.orElseSucceed(() => false));
    if (initialized) {
      return;
    }
    yield* initializeWorkspace(cwd, options).pipe(
      Effect.mapError(
        (error) =>
          new JjError({
            message: `Could not initialize ${cwd}: ${error.message}`,
            args: [],
          }),
      ),
    );
  });

/** Open a workspace through the normal factory so its VCS is detected. */
export const ensureWorkspace = (
  context: RouteContext,
  cwd: string,
): Effect.Effect<void, JjError> => {
  if (context.state.getWorkspace(cwd) !== undefined) {
    return Effect.void;
  }
  return Effect.tryPromise(() => context.state.addWorkspace(cwd)).pipe(
    Effect.mapError(
      (error) =>
        new JjError({
          message: `Could not open workspace: ${
            error instanceof Error ? error.message : String(error)
          }`,
          args: [],
        }),
    ),
    Effect.asVoid,
  );
};
