import { randomUUID } from "node:crypto";
import type { FileSystem } from "@effect/platform";
import { Clock, DateTime, Effect } from "effect";
import { describeCause, StoreError } from "./errors.js";

const encoder = new TextEncoder();

const toStoreError =
  (operation: string, path: string) =>
  (cause: unknown): StoreError =>
    new StoreError({ message: describeCause(cause), operation, path });

/** Read a file's text, or `undefined` when it does not exist. */
export const readTextIfExists = (
  fs: FileSystem.FileSystem,
  path: string,
): Effect.Effect<string | undefined, StoreError> =>
  Effect.gen(function* () {
    const exists = yield* fs
      .exists(path)
      .pipe(Effect.mapError(toStoreError("stat", path)));
    if (!exists) {
      return undefined;
    }
    return yield* fs
      .readFileString(path)
      .pipe(Effect.mapError(toStoreError("read", path)));
  });

const syncFile = (
  fs: FileSystem.FileSystem,
  path: string,
): Effect.Effect<void, StoreError> =>
  Effect.scoped(
    Effect.gen(function* () {
      const file = yield* fs.open(path, { flag: "r+" });
      yield* file.sync;
    }),
  ).pipe(Effect.mapError(toStoreError("sync", path)));

/** Write a file atomically: a temp file, fsync, then rename over the target. */
export const writeAtomic = (
  fs: FileSystem.FileSystem,
  path: string,
  contents: string,
): Effect.Effect<void, StoreError> =>
  Effect.gen(function* () {
    // A unique suffix per write: two writes to the same target (a snapshot and
    // a manifest, or overlapping appends) must never share a temp path, or one
    // rename can clobber the other's temp file.
    const temporary = `${path}.${String(process.pid)}.${randomUUID()}.tmp`;
    yield* fs
      .writeFileString(temporary, contents)
      .pipe(Effect.mapError(toStoreError("write", path)));
    yield* syncFile(fs, temporary);
    yield* fs
      .rename(temporary, path)
      .pipe(Effect.mapError(toStoreError("rename", path)));
  });

/** Append one line and fsync it. */
export const appendLine = (
  fs: FileSystem.FileSystem,
  path: string,
  line: string,
): Effect.Effect<void, StoreError> =>
  Effect.scoped(
    Effect.gen(function* () {
      const file = yield* fs.open(path, { flag: "a" });
      yield* file.writeAll(encoder.encode(`${line}\n`));
      yield* file.sync;
    }),
  ).pipe(Effect.mapError(toStoreError("append", path)));

/** Move a corrupt snapshot aside as `state.corrupt-<stamp>.json`. */
export const quarantineSnapshot = (
  fs: FileSystem.FileSystem,
  path: string,
): Effect.Effect<string, StoreError> =>
  Effect.gen(function* () {
    const millis = yield* Clock.currentTimeMillis;
    const stamp = DateTime.formatIso(DateTime.unsafeMake(millis)).replaceAll(
      /[:.]/gu,
      "-",
    );
    const destination = `${path.replace(/\.json$/u, "")}.corrupt-${stamp}.json`;
    yield* fs
      .rename(path, destination)
      .pipe(Effect.mapError(toStoreError("quarantine", path)));
    return destination;
  });
