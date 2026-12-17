import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { join } from "node:path";
import { initializeWorkspace } from "../kiln/adapters/projectSetup.js";
import type { InitializeWorkspaceOptions } from "../kiln/adapters/projectSetup.js";

import { validateOrchestrationState } from "../OrchestrateServicePrepare.js";
import type { OrchestrateFlags } from "../orchestrate/index.js";
import type { RouteContext } from "./route-types.js";
import { JjError } from "../kiln/jj/service.js";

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

/**
 * The reason this launch cannot start, or undefined when its workspace is
 * ready. Runs before the launch is accepted so a dirty working copy or an
 * unusable config stays in the launch form.
 */
export const ensureOrchestrationState = (
  cwd: string,
  flags: OrchestrateFlags,
): Effect.Effect<string | undefined, never, FileSystem.FileSystem> =>
  validateOrchestrationState({ cwd, flags }).pipe(
    Effect.match({
      onFailure: (error) => error.message,
      onSuccess: () => undefined,
    }),
  );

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
