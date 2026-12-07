/**
 * Port/lock acquisition and owned-handle construction for the bootstrap. A
 * fixed port is known before binding, so the lock is taken first and a live
 * owner is reused without ever binding its port. An ephemeral port is only
 * known after binding, so bind first and close the socket again if the lock
 * turns out to be owned.
 */

import { Effect } from "effect";
import { createServer } from "node:http";
import type { Server } from "node:http";
import {
  boundPort,
  closeServer,
  listen,
} from "../../dashboard/server-transport.js";
import { makeLossReporter } from "./bootstrap-loss.js";
import type { LossReporter } from "./bootstrap-loss.js";
import {
  newToken,
  ownedByAnother,
  ownedHandle,
} from "./bootstrap-support.js";
import type {
  KilnServer,
  StartError,
  StartServerOptions,
} from "./bootstrap-types.js";
import { closeStarted, startOwned } from "./bootstrap-start.js";
import type { StartedOwned } from "./bootstrap-start.js";
import {
  acquireServerLock,
  readEntry,
  releaseServerLock,
  ServerBootstrapError,
} from "./lifecycle.js";
import type { ServerLock, ServerLockResult } from "./lifecycle.js";
import type { FileSystem } from "./runtime.js";

const asBootstrap =
  (message: string) =>
  (cause: { readonly message: string }): ServerBootstrapError =>
    new ServerBootstrapError({ message: `${message}: ${cause.message}` });

const acquireStoreLock = (input: {
  readonly directory: string;
  readonly port: number;
  readonly token: string;
  readonly version: string;
  readonly staleMs?: number;
}): Effect.Effect<
  ServerLockResult,
  ServerBootstrapError,
  FileSystem.FileSystem
> =>
  acquireServerLock({
    dataDir: input.directory,
    port: input.port,
    token: input.token,
    version: input.version,
    ...(input.staleMs === undefined ? {} : { staleMs: input.staleMs }),
  }).pipe(Effect.mapError(asBootstrap("Could not take the server lock")));

type BoundServer =
  | { readonly kind: "bound"; readonly server: Server; readonly port: number }
  | { readonly kind: "owned"; readonly lock: ServerLock };

interface LockInput {
  readonly server: Server;
  readonly directory: string;
  readonly token: string;
  readonly version: string;
  readonly staleMs?: number;
}

const bindEphemeral = (
  input: LockInput,
): Effect.Effect<BoundServer, ServerBootstrapError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    yield* listen(input.server, 0).pipe(
      Effect.mapError(asBootstrap("Could not start the server")),
    );
    const port = boundPort(input.server, 0);
    const lock = yield* acquireStoreLock({
      directory: input.directory,
      port,
      token: input.token,
      version: input.version,
      ...(input.staleMs === undefined ? {} : { staleMs: input.staleMs }),
    }).pipe(
      // The socket is bound but the lock could not be taken; close it so a
      // failed start never leaves a listening server behind.
      Effect.tapError(() => closeServer(input.server).pipe(Effect.ignore)),
    );
    return lock.status === "owned"
      ? { kind: "owned" as const, lock: lock.lock }
      : { kind: "bound" as const, server: input.server, port };
  });

const bindFixed = (
  input: LockInput & { readonly port: number },
): Effect.Effect<BoundServer, ServerBootstrapError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const lock = yield* acquireStoreLock({
      directory: input.directory,
      port: input.port,
      token: input.token,
      version: input.version,
      ...(input.staleMs === undefined ? {} : { staleMs: input.staleMs }),
    });
    if (lock.status === "owned") {
      yield* closeServer(input.server).pipe(Effect.ignore);
      return { kind: "owned" as const, lock: lock.lock };
    }
    yield* listen(input.server, input.port).pipe(
      Effect.mapError(asBootstrap("Could not start the server")),
      // The lock is ours but the socket could not be bound; release it so a
      // retry can take it rather than age out of a lock nothing holds.
      Effect.tapError(() =>
        releaseServerLock({
          dataDir: input.directory,
          token: input.token,
        }).pipe(Effect.ignore),
      ),
    );
    return { kind: "bound" as const, server: input.server, port: input.port };
  });

const acquireBoundServer = (input: {
  readonly options: StartServerOptions;
  readonly directory: string;
  readonly token: string;
  readonly version: string;
}): Effect.Effect<BoundServer, ServerBootstrapError, FileSystem.FileSystem> => {
  const requestedPort =
    input.options.port === undefined || input.options.port === 0
      ? undefined
      : input.options.port;
  const server = createServer();
  const lockInput: LockInput = {
    server,
    directory: input.directory,
    token: input.token,
    version: input.version,
    ...(input.options.staleMs === undefined
      ? {}
      : { staleMs: input.options.staleMs }),
  };
  return requestedPort === undefined
    ? bindEphemeral(lockInput)
    : bindFixed({ ...lockInput, port: requestedPort });
};

const abandon = (server: Server, directory: string, token: string) =>
  Effect.all(
    [
      closeServer(server).pipe(Effect.ignore),
      releaseServerLock({ dataDir: directory, token }).pipe(Effect.ignore),
    ],
    { discard: true },
  );

const ownedServer = (input: {
  readonly started: StartedOwned;
  readonly directory: string;
  readonly version: string;
  readonly generation: number;
  readonly token: string;
  readonly lost: LossReporter;
}): KilnServer =>
  ownedHandle({
    url: input.started.dashboard.url,
    version: input.version,
    generation: input.generation,
    directory: input.directory,
    store: input.started.store,
    lost: input.lost.promise,
    close: closeStarted({
      started: input.started,
      directory: input.directory,
      token: input.token,
    }),
  });

export const takeOwnership = (
  options: StartServerOptions,
  input: {
    readonly workspaceId: string;
    readonly directory: string;
    readonly dataHome: string;
    readonly version: string;
  },
): Effect.Effect<KilnServer, StartError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const entry = yield* readEntry();
    const generation = (entry?.generation ?? 0) + 1;
    const token = newToken();
    const lost = makeLossReporter();
    const bound = yield* acquireBoundServer({
      options,
      directory: input.directory,
      token,
      version: input.version,
    });
    if (bound.kind === "owned") {
      return ownedByAnother(bound.lock, input.directory, entry);
    }
    const started = yield* startOwned({
      options,
      server: bound.server,
      port: bound.port,
      directory: input.directory,
      dataHome: input.dataHome,
      workspaceId: input.workspaceId,
      version: input.version,
      generation,
      token,
      lost,
    }).pipe(
      Effect.tapError(() => abandon(bound.server, input.directory, token)),
    );
    return ownedServer({
      started,
      directory: input.directory,
      version: input.version,
      generation,
      token,
      lost,
    });
  });
