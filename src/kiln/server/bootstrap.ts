/**
 * Boot one local Kiln server for a workspace: reuse a live server when
 * discovery finds one, otherwise take ownership of the store and start it. A
 * live lock is reused; a stale discovery entry or lock is taken over. Only one
 * server ever owns a store. The Effect-typed helpers stay un-exported so Effect
 * never reaches the published `.d.ts` surface.
 */

import { Effect } from "effect";
import {
  DEFAULT_VERSION,
  usedHandle,
  workspaceIdFor,
} from "./bootstrap-support.js";
import type {
  KilnServer,
  StartError,
  StartServerOptions,
} from "./bootstrap-types.js";
import { takeOwnership } from "./bootstrap-own.js";
import {
  probeServerHealth,
  readDiscovery,
  resolveStoreLocation,
} from "./lifecycle.js";
import { serverRuntime } from "./runtime.js";
import type { FileSystem } from "./runtime.js";

export type {
  KilnServer,
  ServerLost,
  StartServerOptions,
} from "./bootstrap-types.js";

const startEffect = (
  options: StartServerOptions,
): Effect.Effect<KilnServer, StartError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const version = options.version ?? DEFAULT_VERSION;
    const workspaceId = options.workspaceId ?? workspaceIdFor(options.cwd);
    const location = yield* resolveStoreLocation({
      workspaceId,
      ...(options.dataHome === undefined ? {} : { dataHome: options.dataHome }),
      ...(options.home === undefined ? {} : { home: options.home }),
    });
    const discovery = yield* readDiscovery(
      options.healthProbe ?? probeServerHealth,
    );
    if (discovery.status === "live") {
      return usedHandle({
        url: discovery.server.url,
        pid: discovery.server.pid,
        version: discovery.server.version,
        generation: discovery.server.generation,
        directory: location.directory,
      });
    }
    return yield* takeOwnership(options, {
      workspaceId,
      directory: location.directory,
      dataHome: location.dataHome,
      version,
    });
  });

/**
 * Start the local server for a workspace, or reuse the live one the discovery
 * file already points at. Resolves once the server is serving; `close` stops it
 * and releases the lock.
 */
export const startServer = (options: StartServerOptions): Promise<KilnServer> =>
  serverRuntime.runPromise(startEffect(options));
