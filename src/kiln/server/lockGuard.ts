import type { FileSystem } from "@effect/platform";
import { Effect, Option, Schema } from "effect";
import type { ServerLockError } from "./errors.js";
import {
  hasCode,
  lockIoError,
  nextTemp,
  pidAlive,
} from "./lockFile.js";

/**
 * The takeover guard: a second, short-lived file that serializes every mutation
 * of an existing lock. Only its holder may replace or refresh the lock, so two
 * processes recovering the same stale lock cannot both install their own.
 */
interface TakeoverGuard {
  readonly pid: number;
  readonly token: string;
  readonly at: number;
}

const guardSchema = Schema.Struct({
  pid: Schema.Number,
  token: Schema.String,
  at: Schema.Number,
});

const decodeGuard = Schema.decodeUnknownOption(Schema.parseJson(guardSchema));

const encodeGuard = Schema.encode(Schema.parseJson(guardSchema));

const guardToJson = (
  guard: TakeoverGuard,
  guardPath: string,
): Effect.Effect<string, ServerLockError> =>
  encodeGuard(guard).pipe(
    Effect.map((json) => `${json}\n`),
    Effect.mapError((error) => lockIoError("encode", guardPath, error)),
  );

const readGuard = (
  fs: FileSystem.FileSystem,
  guardPath: string,
): Effect.Effect<Option.Option<TakeoverGuard>> =>
  fs.readFileString(guardPath).pipe(
    Effect.map((text) => decodeGuard(text)),
    Effect.orElseSucceed(() => Option.none<TakeoverGuard>()),
  );

/**
 * Create the guard with its complete contents, atomically. The temp file is
 * written in full and hard-linked into place; `link` fails with `EEXIST` when
 * another process already holds it, so a reader never sees a partial guard.
 */
const createGuard = (
  fs: FileSystem.FileSystem,
  guardPath: string,
  contents: string,
): Effect.Effect<boolean, ServerLockError> => {
  const temp = nextTemp(guardPath);
  return fs.writeFileString(temp, contents, { flag: "w", mode: 0o600 }).pipe(
    Effect.mapError((error) => lockIoError("write", temp, error)),
    Effect.zipRight(fs.link(temp, guardPath).pipe(Effect.as(true))),
    Effect.catchAll((error) =>
      hasCode(error, "EEXIST")
        ? Effect.succeed(false)
        : Effect.fail(lockIoError("create", guardPath, error)),
    ),
    Effect.ensuring(fs.remove(temp).pipe(Effect.ignore)),
  );
};

/**
 * Create the guard, or clear one whose owner is dead or unreadable. Returns
 * `true` only when this process now holds it; `false` means the caller should
 * back off and retry. A live pid is never cleared, regardless of age.
 */
export const acquireTakeoverGuard = (
  fs: FileSystem.FileSystem,
  guardPath: string,
  owner: { readonly token: string; readonly nowMs: number },
): Effect.Effect<boolean, ServerLockError> =>
  Effect.gen(function* () {
    const guard: TakeoverGuard = {
      pid: process.pid,
      token: owner.token,
      at: owner.nowMs,
    };
    const contents = yield* guardToJson(guard, guardPath);
    const created = yield* createGuard(fs, guardPath, contents);
    if (created) {
      return true;
    }
    const existing = yield* readGuard(fs, guardPath);
    const abandoned = Option.isNone(existing) || !pidAlive(existing.value.pid);
    if (abandoned) {
      yield* fs.remove(guardPath).pipe(Effect.ignore);
    }
    return false;
  });

/** Remove the guard if this token still holds it. */
export const releaseTakeoverGuard = (
  fs: FileSystem.FileSystem,
  guardPath: string,
  token: string,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const existing = yield* readGuard(fs, guardPath);
    if (Option.isSome(existing) && existing.value.token === token) {
      yield* fs.remove(guardPath).pipe(Effect.ignore);
    }
  });

/**
 * Run `body` while this process holds the takeover guard, so no two processes
 * mutate the lock at once. `undefined` means the guard was busy; the caller
 * should back off and retry.
 */
export const withTakeoverGuard = <A>(
  context: {
    readonly fs: FileSystem.FileSystem;
    readonly guardPath: string;
    readonly token: string;
    readonly nowMs: number;
  },
  body: Effect.Effect<A, ServerLockError>,
): Effect.Effect<A | undefined, ServerLockError> =>
  Effect.gen(function* () {
    const held = yield* acquireTakeoverGuard(
      context.fs,
      context.guardPath,
      context,
    );
    if (!held) {
      return undefined;
    }
    return yield* body.pipe(
      Effect.ensuring(
        releaseTakeoverGuard(context.fs, context.guardPath, context.token),
      ),
    );
  });
