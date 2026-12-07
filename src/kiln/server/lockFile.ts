import type { FileSystem } from "@effect/platform";
import { DateTime, Effect, Option, Schema } from "effect";
import { ServerLockError } from "./errors.js";

/**
 * Low-level storage and health probes for the server lock. `lock.ts` owns the
 * acquire/release protocol; this module reads, writes and replaces the on-disk
 * lock, runs work under its short-lived takeover guard, and answers whether a
 * recorded owner is alive.
 */

/** The on-disk server lock. */
export interface ServerLock {
  /** Process id of the owning server. */
  readonly pid: number;
  /** Port the owning server listens on. */
  readonly port: number;
  /** Bearer token clients use to authenticate to the server. */
  readonly token: string;
  /** ISO time at which the owner first took the lock. */
  readonly startedAt: string;
  /**
   * ISO time at which the owner last proved it was alive. The owner refreshes
   * this while it runs; it falls back to `startedAt` for a lock written without
   * one, so older locks still age out.
   */
  readonly heartbeatAt: string;
  /** Version of the owning server. */
  readonly version: string;
}

/** A lock read from disk, or the fact that none exists. */
export interface ExistingLock {
  readonly exists: boolean;
  readonly lock?: ServerLock;
}

const rawLockSchema = Schema.Struct({
  pid: Schema.Number,
  port: Schema.Number,
  token: Schema.String,
  startedAt: Schema.String,
  heartbeatAt: Schema.optionalWith(Schema.String, { default: () => "" }),
  version: Schema.String,
});

type RawLock = Schema.Schema.Type<typeof rawLockSchema>;

const decodeRawLock = Schema.decodeUnknownOption(
  Schema.parseJson(rawLockSchema),
);

const normalize = (raw: RawLock): ServerLock => ({
  ...raw,
  heartbeatAt: raw.heartbeatAt === "" ? raw.startedAt : raw.heartbeatAt,
});

const encodeLock = Schema.encode(Schema.parseJson(rawLockSchema));

/** Serialize a lock the way it is written to disk. */
export const lockToJson = (
  lock: ServerLock,
): Effect.Effect<string, ServerLockError> =>
  encodeLock(lock).pipe(
    Effect.map((json) => `${json}\n`),
    Effect.mapError((error) => lockIoError("encode", "lock.json", error)),
  );

export const hasCode = (error: unknown, code: string): boolean => {
  if (!(error instanceof Error)) {
    return false;
  }
  if ("code" in error && error.code === code) {
    return true;
  }
  return "cause" in error ? hasCode(error.cause, code) : false;
};

/** A tagged IO failure naming the path and what went wrong. */
export const lockIoError = (
  action: string,
  path: string,
  error: unknown,
): ServerLockError =>
  new ServerLockError({
    message: `Could not ${action} the server lock at ${path}: ${
      error instanceof Error ? error.message : String(error)
    }`,
  });

/** Read the lock, distinguishing an absent file from a malformed one. */
export const readLock = (
  fs: FileSystem.FileSystem,
  path: string,
): Effect.Effect<ExistingLock, ServerLockError> =>
  fs.readFileString(path).pipe(
    Effect.map((text): ExistingLock => {
      const decoded = decodeRawLock(text);
      return Option.isSome(decoded)
        ? { exists: true, lock: normalize(decoded.value) }
        : { exists: true };
    }),
    Effect.catchAll((error) =>
      hasCode(error, "ENOENT")
        ? Effect.succeed<ExistingLock>({ exists: false })
        : Effect.fail(lockIoError("read", path, error)),
    ),
  );

/** Whether a process is running; a probe without permission still means alive. */
export const pidAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return hasCode(error, "EPERM");
  }
};

/**
 * Whether the recorded owner still holds the lock. A live pid alone is not
 * enough: the heartbeat must be no older than the staleness window, so a server
 * that is still running and refreshing its lock is never taken over for being
 * long-lived, while a lock left by a reused pid does age out.
 */
export const heldByLiveServer = (
  lock: ServerLock,
  nowMs: number,
  staleMs: number,
): boolean => {
  const heartbeat = DateTime.make(lock.heartbeatAt);
  const age = Option.isSome(heartbeat)
    ? nowMs - DateTime.toEpochMillis(heartbeat.value)
    : undefined;
  return pidAlive(lock.pid) && age !== undefined && age <= staleMs;
};

let tempSeq = 0;

export const nextTemp = (path: string): string => {
  tempSeq += 1;
  return `${path}.${process.pid}-${tempSeq}.tmp`;
};

/** Write `contents` only if `path` does not exist; `false` when it does. */
export const writeNew = (
  fs: FileSystem.FileSystem,
  path: string,
  contents: string,
): Effect.Effect<boolean, ServerLockError> =>
  fs.writeFileString(path, contents, { flag: "wx", mode: 0o600 }).pipe(
    Effect.as(true),
    Effect.catchAll((error) =>
      hasCode(error, "EEXIST")
        ? Effect.succeed(false)
        : Effect.fail(lockIoError("create", path, error)),
    ),
  );

/**
 * Replace `path` in one atomic step: write a sibling temp file (owner-only
 * `0o600`) and rename it over `path`. `rename` never leaves the lock absent, so
 * a concurrent creator cannot slip in between a removal and a write.
 */
export const overwrite = (
  fs: FileSystem.FileSystem,
  path: string,
  contents: string,
): Effect.Effect<void, ServerLockError> => {
  const temp = nextTemp(path);
  return fs.writeFileString(temp, contents, { flag: "w", mode: 0o600 }).pipe(
    Effect.mapError((error) => lockIoError("write", temp, error)),
    Effect.zipRight(
      fs
        .rename(temp, path)
        .pipe(Effect.mapError((error) => lockIoError("replace", path, error))),
    ),
    Effect.ensuring(fs.remove(temp).pipe(Effect.ignore)),
  );
};
