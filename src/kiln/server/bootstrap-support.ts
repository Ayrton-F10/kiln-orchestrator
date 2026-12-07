/**
 * Pure builders the server bootstrap composes. They stay free of Effect and of
 * the public `.d.ts` surface, so importing them never leaks internals.
 */

import { randomBytes } from "node:crypto";
import type {
  KilnServer,
  ServerLost,
  StartServerOptions,
} from "./bootstrap-types.js";
import type { ServerEntry, ServerLock, WorkspaceStore } from "./lifecycle.js";

export { VERSION as DEFAULT_VERSION } from "../../version.js";

/** A fresh bearer token for a server's discovery entry and lock. */
export const newToken = (): string => randomBytes(32).toString("hex");

/** A safe, collision-free store directory name for a workspace root. */
export const workspaceIdFor = (cwd: string): string =>
  Buffer.from(cwd, "utf8").toString("base64url");

/** Join two surfaced state errors, keeping both. */
export const mergeStateError = (
  existing: string | undefined,
  next: string,
): string =>
  existing === undefined || existing === "" ? next : `${existing} ${next}`;

/**
 * The loss a reused server never reports: this process does not own its store,
 * so it can never lose it. `Promise.race([])` never settles, which keeps the
 * handle's shape uniform without implying the reused server can be taken over.
 */
const NEVER_LOST: Promise<ServerLost> = Promise.race<ServerLost>([]);

/** A handle for a live server this process reuses but does not own. */
export const usedHandle = (input: {
  readonly url: string;
  readonly pid: number;
  readonly version: string;
  readonly generation: number;
  readonly directory: string;
}): KilnServer => ({
  url: input.url,
  pid: input.pid,
  version: input.version,
  generation: input.generation,
  reused: true,
  directory: input.directory,
  store: undefined,
  lost: NEVER_LOST,
  close: () => Promise.resolve(),
});

/** A handle for the live owner a lock already names. */
export const ownedByAnother = (
  lock: ServerLock,
  directory: string,
  entry: ServerEntry | undefined,
): KilnServer =>
  usedHandle({
    url: `http://127.0.0.1:${String(lock.port)}/`,
    pid: lock.pid,
    version: lock.version,
    generation: entry?.generation ?? 0,
    directory,
  });

/** A handle for a server this process owns and bound. */
export const ownedHandle = (input: {
  readonly url: string;
  readonly version: string;
  readonly generation: number;
  readonly directory: string;
  readonly store: WorkspaceStore;
  readonly lost: Promise<ServerLost>;
  readonly close: () => Promise<void>;
}): KilnServer => ({
  url: input.url,
  pid: process.pid,
  version: input.version,
  generation: input.generation,
  reused: false,
  directory: input.directory,
  store: input.store,
  lost: input.lost,
  close: input.close,
});

/**
 * The store options for one workspace, dropping absent overrides. `dataHome`
 * is the root the caller already resolved, so the store and the lock file are
 * derived from one value and cannot disagree if the environment changes
 * between resolving and opening.
 */
export const storeOptions = (
  options: StartServerOptions,
  workspaceId: string,
  dataHome: string,
) => ({
  cwd: options.cwd,
  workspaceId,
  writer: options.writer ?? `kiln-server-${String(process.pid)}`,
  dataHome,
  ...(options.snapshotEvery === undefined
    ? {}
    : { snapshotEvery: options.snapshotEvery }),
});

/** The dashboard options for one bound server, dropping absent overrides. */
export const dashboardOptions = (
  options: StartServerOptions,
  port: number,
) => ({
  cwd: options.cwd,
  port,
  ...(options.vcs === undefined ? {} : { vcs: options.vcs }),
  ...(options.dshBridgeToken === undefined
    ? {}
    : { dshBridgeToken: options.dshBridgeToken }),
});
