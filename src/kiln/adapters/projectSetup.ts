// Project setup: config, scaffold and workspace initialization.

import { Effect } from "effect";
import { errorMessage } from "../errorMessage.js";
import { InitError as InitErrorClass } from "../errors.js";
import {
  initializeWorkspace as initializeWorkspacePromise,
  readScaffoldConfig as readScaffoldConfigPromise,
  scaffold as scaffoldPromise,
} from "../engine/init.js";
import type {
  InitializeWorkspaceOptions,
  InitializeWorkspaceResult,
  ScaffoldConfig,
  ScaffoldOptions,
  ScaffoldResult,
} from "../engine/init.js";

export { ConfigDirError, InitError } from "../errors.js";
export type {
  InitializeWorkspaceOptions,
  ScaffoldConfig,
} from "../engine/init.js";

const trySandcastle = <A, Err>(
  call: () => Promise<A>,
  onError: (cause: unknown) => Err,
): Effect.Effect<A, Err> => Effect.tryPromise({ try: call, catch: onError });

export const readScaffoldConfig = (
  repoDir: string,
): Effect.Effect<ScaffoldConfig | undefined, InitErrorClass> =>
  trySandcastle(
    () => readScaffoldConfigPromise(repoDir),
    (cause) => new InitErrorClass({ message: errorMessage(cause) }),
  );

export const scaffold = (
  repoDir: string,
  options: ScaffoldOptions,
): Effect.Effect<ScaffoldResult, InitErrorClass> =>
  trySandcastle(
    () => scaffoldPromise(repoDir, options),
    (cause) => new InitErrorClass({ message: errorMessage(cause) }),
  );

export const initializeWorkspace = (
  repoDir: string,
  options?: InitializeWorkspaceOptions,
): Effect.Effect<InitializeWorkspaceResult, InitErrorClass> =>
  trySandcastle(
    () => initializeWorkspacePromise(repoDir, options),
    (cause) => new InitErrorClass({ message: errorMessage(cause) }),
  );
