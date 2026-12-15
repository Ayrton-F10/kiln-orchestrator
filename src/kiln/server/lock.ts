import { FileSystem } from "@effect/platform";
import { DateTime, Duration, Effect, Option } from "effect";
import { join } from "node:path";
import { ServerLockError } from "./errors.js";
import type { ServerLock } from "./lockFile.js";
import {
  heldByLiveServer,
  lockIoError,
  lockToJson,
  overwrite,
  readLock,
  writeNew,
} from "./lockFile.js";
import { withTakeoverGuard } from "./lockGuard.js";

/**
 * A process-level, single-writer lock for one server's store. `lock.json` holds
 * the owner's `pid`, `port`, bearer `token`, `startedAt`, a refreshed
 * `heartbeatAt` and `version`. An absent lock is created atomically (`wx`); an
 * existing one is reused while its pid is alive and its heartbeat is fresh, and
 * taken over when the pid is dead, the heartbeat is stale or the file is
 * malformed. A short-lived guard makes takeover atomic.
 */

/** How long a heartbeat may stay fresh before its owner is considered stale. */
export const DEFAULT_SERVER_LOCK_STALE_MS = 60_000;

const LOCK_FILE = "lock.json";
const TAKEOVER_SUFFIX = ".takeover";
const ACQUIRE_ATTEMPTS = 8;
const RETRY_DELAY_MS = 15;

/**
 * `acquired` means this process now owns the store; `owned` means a live server
 * already does, so the caller should reuse it instead of starting a second.
 */
export type ServerLockResult =
  | { readonly status: "acquired"; readonly lock: ServerLock }
  | { readonly status: "owned"; readonly lock: ServerLock };

/** The outcome of a heartbeat refresh: still ours, or taken over by another. */
export type ServerLockRefresh = "refreshed" | "lost";

export interface AcquireServerLockOptions {
  /** Directory the store's data — and its lock file — live in. */
  readonly dataDir: string;
  /** Port of the server taking the lock. */
  readonly port: number;
  /** Bearer token the new server hands to its clients. */
  readonly token: string;
  /** Version of the server taking the lock. */
  readonly version: string;
  /** A heartbeat older than this is taken over. Defaults to one minute. */
  readonly staleMs?: number;
}

export interface RefreshServerLockOptions {
  /** Directory the store's data — and its lock file — live in. */
  readonly dataDir: string;
  /** The token the acquiring server recorded. */
  readonly token: string;
}

export interface ReleaseServerLockOptions {
  /** Directory the store's data — and its lock file — live in. */
  readonly dataDir: string;
  /** The token the acquiring server recorded; a mismatch leaves the lock. */
  readonly token: string;
}

interface LockFiles {
  readonly fs: FileSystem.FileSystem;
  readonly path: string;
  readonly guardPath: string;
  readonly token: string;
  readonly nowMs: number;
}

interface AcquireContext extends LockFiles {
  readonly port: number;
  readonly version: string;
  readonly staleMs: number;
}

/** The lock file next to a store's data directory. */
export const serverLockPath = (dataDir: string): string =>
  join(dataDir, LOCK_FILE);

const nowMs = (): number => DateTime.toEpochMillis(DateTime.unsafeNow());

const isoAt = (epoch: number): string =>
  DateTime.formatIso(DateTime.unsafeMake(epoch));

const lockFrom = (context: AcquireContext): ServerLock => ({
  pid: process.pid,
  port: context.port,
  token: context.token,
  startedAt: isoAt(context.nowMs),
  heartbeatAt: isoAt(context.nowMs),
  version: context.version,
});

const refreshed = (lock: ServerLock, at: number): ServerLock => ({
  ...lock,
  heartbeatAt: isoAt(at),
});

const replaceLock = (
  fs: FileSystem.FileSystem,
  path: string,
  lock: ServerLock,
): Effect.Effect<boolean, ServerLockError> =>
  Effect.gen(function* () {
    const contents = yield* lockToJson(lock);
    yield* overwrite(fs, path, contents);
    const installed = yield* readLock(fs, path);
    const current = installed.lock;
    return (
      current !== undefined &&
      current.pid === lock.pid &&
      current.token === lock.token
    );
  });

const retry = <A>(
  attempt: Effect.Effect<A | undefined, ServerLockError>,
  exhausted: ServerLockError,
): Effect.Effect<A, ServerLockError> =>
  Effect.gen(function* () {
    for (let count = 0; count < ACQUIRE_ATTEMPTS; count += 1) {
      const result = yield* attempt;
      if (result !== undefined) {
        return result;
      }
      yield* Effect.sleep(Duration.millis(RETRY_DELAY_MS));
    }
    return yield* exhausted;
  });

const takeOver = (
  context: AcquireContext,
): Effect.Effect<ServerLockResult | undefined, ServerLockError> =>
  withTakeoverGuard(
    context,
    Effect.gen(function* () {
      const existing = yield* readLock(context.fs, context.path);
      if (
        existing.lock !== undefined &&
        heldByLiveServer(existing.lock, context.nowMs, context.staleMs)
      ) {
        const owned: ServerLockResult = {
          status: "owned",
          lock: existing.lock,
        };
        return owned;
      }
      const lock = lockFrom(context);
      const installed = yield* replaceLock(context.fs, context.path, lock);
      const acquired: ServerLockResult = { status: "acquired", lock };
      return installed ? acquired : undefined;
    }),
  );

const acquireOnce = (
  context: AcquireContext,
): Effect.Effect<ServerLockResult | undefined, ServerLockError> =>
  Effect.gen(function* () {
    const existing = yield* readLock(context.fs, context.path);
    if (
      existing.lock !== undefined &&
      heldByLiveServer(existing.lock, context.nowMs, context.staleMs)
    ) {
      const owned: ServerLockResult = { status: "owned", lock: existing.lock };
      return owned;
    }
    if (!existing.exists) {
      const lock = lockFrom(context);
      const contents = yield* lockToJson(lock);
      const created = yield* writeNew(context.fs, context.path, contents);
      const acquired: ServerLockResult = { status: "acquired", lock };
      return created ? acquired : undefined;
    }
    return yield* takeOver(context);
  });

const refreshOnce = (
  context: LockFiles,
): Effect.Effect<ServerLockRefresh | undefined, ServerLockError> =>
  withTakeoverGuard(
    context,
    Effect.gen(function* () {
      const existing = yield* readLock(context.fs, context.path);
      const { lock } = existing;
      if (lock === undefined || lock.token !== context.token) {
        return "lost" as const;
      }
      const contents = yield* lockToJson(refreshed(lock, context.nowMs));
      yield* overwrite(context.fs, context.path, contents);
      return "refreshed" as const;
    }),
  );

/**
 * Take the store's writer lock. A live owner already holding it is returned as
 * `owned`; otherwise this process becomes the owner.
 */
export const acquireServerLock = (
  options: AcquireServerLockOptions,
): Effect.Effect<ServerLockResult, ServerLockError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = serverLockPath(options.dataDir);
    yield* fs
      .makeDirectory(options.dataDir, { recursive: true })
      .pipe(
        Effect.mapError((error) =>
          lockIoError("create", options.dataDir, error),
        ),
      );
    const context: AcquireContext = {
      fs,
      path,
      guardPath: `${path}${TAKEOVER_SUFFIX}`,
      token: options.token,
      nowMs: nowMs(),
      port: options.port,
      version: options.version,
      staleMs: options.staleMs ?? DEFAULT_SERVER_LOCK_STALE_MS,
    };
    return yield* retry(
      acquireOnce(context),
      new ServerLockError({
        message: `Another Kiln process is taking the server lock at ${path}. Try again.`,
      }),
    );
  });

/**
 * Prove the owner is still alive by advancing the heartbeat. Call it faster
 * than the staleness window so a running server is never taken over; returns
 * `lost` when another server already has.
 */
export const refreshServerLock = (
  options: RefreshServerLockOptions,
): Effect.Effect<ServerLockRefresh, ServerLockError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = serverLockPath(options.dataDir);
    const context: LockFiles = {
      fs,
      path,
      guardPath: `${path}${TAKEOVER_SUFFIX}`,
      token: options.token,
      nowMs: nowMs(),
    };
    return yield* retry(
      refreshOnce(context),
      new ServerLockError({
        message: `Could not refresh the server lock at ${path}: another process is taking it.`,
      }),
    );
  });

/**
 * Remove the lock when this server still owns it; a lock another server has
 * since taken over is left alone.
 */
export const releaseServerLock = (
  options: ReleaseServerLockOptions,
): Effect.Effect<void, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = serverLockPath(options.dataDir);
    const context: LockFiles = {
      fs,
      path,
      guardPath: `${path}${TAKEOVER_SUFFIX}`,
      token: options.token,
      nowMs: nowMs(),
    };
    yield* withTakeoverGuard(
      context,
      Effect.gen(function* () {
        const held = yield* readLock(fs, path).pipe(Effect.option);
        if (Option.isNone(held) || held.value.lock?.token !== options.token) {
          return;
        }
        yield* fs.remove(path).pipe(Effect.ignore);
      }),
    ).pipe(Effect.ignore);
  });
