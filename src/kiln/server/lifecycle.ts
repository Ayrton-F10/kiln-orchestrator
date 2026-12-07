/**
 * Server-lifecycle primitives shared by the bootstrap: thin wrappers that turn
 * the store's and discovery's promise APIs into Effects, resolve where a
 * workspace's store and lock live, and re-export the lock Effects. Every
 * failure is a {@link ServerBootstrapError} so the bootstrap has one error
 * channel.
 */

import { Effect } from "effect";
import { homedir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import type { HealthProbe, ServerDiscovery, ServerEntry } from "./discovery.js";
import {
  clearServerDiscovery,
  readServerDiscovery,
  readServerEntry,
  writeServerDiscovery,
} from "./discovery.js";
import { describeCause, ServerBootstrapError } from "./errors.js";
import { storeDirectory } from "./store-paths.js";
import { createWorkspaceStore, importLegacyDashboardState } from "./store.js";
import type { WorkspaceStore } from "./store.js";

export {
  acquireServerLock,
  refreshServerLock,
  releaseServerLock,
} from "./lock.js";
export { probeServerHealth } from "./discovery.js";
export { describeCause, ServerBootstrapError } from "./errors.js";
export type { ServerLock } from "./lockFile.js";
export type { ServerLockRefresh, ServerLockResult } from "./lock.js";
export type {
  HealthProbe,
  ServerDiscovery,
  ServerEntry,
} from "./discovery.js";
export type { WorkspaceStore } from "./store.js";

const bootstrapError = (
  message: string,
  cause: unknown,
): ServerBootstrapError =>
  new ServerBootstrapError({ message: `${message}: ${describeCause(cause)}` });

const fromPromise = <A>(
  message: string,
  run: () => Promise<A>,
): Effect.Effect<A, ServerBootstrapError> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => bootstrapError(message, cause),
  });

/** Read the discovery file, wrapping a read failure as a bootstrap error. */
export const readDiscovery = (
  probe: HealthProbe,
): Effect.Effect<ServerDiscovery, ServerBootstrapError> =>
  fromPromise("Could not read the server discovery file", () =>
    readServerDiscovery(probe),
  );

/** Read the discovery entry as written, or `undefined` when there is none. */
export const readEntry = (): Effect.Effect<
  ServerEntry | undefined,
  ServerBootstrapError
> =>
  fromPromise("Could not read the server discovery entry", () =>
    readServerEntry(),
  );

/** Write the discovery entry; a write failure is a bootstrap error. */
export const writeDiscovery = (
  entry: ServerEntry,
): Effect.Effect<void, ServerBootstrapError> =>
  fromPromise("Could not write the server discovery file", () =>
    writeServerDiscovery(entry),
  );

/**
 * Remove the discovery file only when it still belongs to this server. The
 * owner is identified by its token, not its pid: a same-process restart — the
 * common case, since the new server shares the pid — would otherwise clear a
 * live successor's entry.
 */
export const clearDiscoveryIfOwned = (token: string): Effect.Effect<void> =>
  Effect.gen(function* () {
    const entry = yield* readEntry().pipe(
      Effect.orElseSucceed(() => undefined),
    );
    if (entry === undefined || entry.token !== token) {
      return;
    }
    yield* fromPromise("Could not clear the server discovery file", () =>
      clearServerDiscovery(),
    ).pipe(Effect.ignore);
  });

/** The store directory and the data root it was resolved against. */
export interface ResolvedStoreLocation {
  /** The workspace's store directory, and the home of its lock file. */
  readonly directory: string;
  /** The resolved data root, passed to `createWorkspaceStore` for agreement. */
  readonly dataHome: string;
}

/** How a workspace's store is located. */
export interface StoreLocationInput {
  readonly workspaceId: string;
  readonly dataHome?: string;
  readonly home?: string;
}

const dataRoot = (input: StoreLocationInput): string => {
  if (input.dataHome !== undefined) {
    return input.dataHome;
  }
  const xdg = env["XDG_DATA_HOME"];
  return xdg === undefined || xdg === ""
    ? join(input.home ?? homedir(), ".local", "share")
    : xdg;
};

/**
 * Resolve where a workspace's store — and its lock file — live, settling the
 * data root the same way `createWorkspaceStore` will so the lock and the log
 * never disagree about the directory.
 */
export const resolveStoreLocation = (
  input: StoreLocationInput,
): Effect.Effect<ResolvedStoreLocation, ServerBootstrapError> =>
  Effect.try({
    try: () => {
      const dataHome = dataRoot(input);
      return {
        directory: storeDirectory({ workspaceId: input.workspaceId, dataHome }),
        dataHome,
      };
    },
    catch: (cause) =>
      bootstrapError("Could not resolve the workspace store", cause),
  });

/** Options for opening one workspace's store. */
export interface OpenWorkspaceStoreOptions extends StoreLocationInput {
  /** Workspace root, home of the legacy state to import on first start. */
  readonly cwd: string;
  /** The identity of the process writing the store. */
  readonly writer: string;
  /** Snapshot after this many appends. */
  readonly snapshotEvery?: number;
}

/**
 * Open the workspace's store and run the one-shot legacy import. The store is
 * the single writer for the workspace; a corrupt snapshot is quarantined and
 * surfaced as `state.stateError`, never silently replaced.
 */
export const openWorkspaceStore = (
  input: OpenWorkspaceStoreOptions,
): Effect.Effect<WorkspaceStore, ServerBootstrapError> =>
  Effect.gen(function* () {
    const store = yield* fromPromise("Could not open the workspace store", () =>
      createWorkspaceStore({
        workspaceId: input.workspaceId,
        writer: input.writer,
        // Prefer the root the caller already resolved, so the store and the
        // lock file are derived from one value even if the environment changes.
        dataHome: input.dataHome ?? dataRoot(input),
        ...(input.snapshotEvery === undefined
          ? {}
          : { snapshotEvery: input.snapshotEvery }),
      }),
    );
    yield* fromPromise("Could not import the legacy dashboard state", () =>
      importLegacyDashboardState(store, input.cwd),
    );
    return store;
  });
