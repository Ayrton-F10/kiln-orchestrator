import type { FileSystem } from "@effect/platform";
import { DateTime, Effect, Either } from "effect";
import { describeCause, StoreError } from "./errors.js";
import {
  checksum,
  decodeManifest,
  decodeSnapshot,
  encodeManifest,
  encodeSnapshot,
  stateToSnapshot,
} from "./store-files.js";
import {
  quarantineSnapshot,
  readTextIfExists,
  writeAtomic,
} from "./store-io.js";
import { manifestPath, snapshotPath } from "./store-paths.js";
import { emptyManifest, MANIFEST_VERSION } from "./store-types.js";
import type { StoreManifest, StoreState } from "./store-types.js";

/** A snapshot as loaded for replay, or the reason it was not. */
export interface LoadedSnapshot {
  readonly state: StoreState | undefined;
  /** The log line the snapshot folds to; replay starts at this line. */
  readonly from: number;
  readonly stateError: string | undefined;
  readonly readOnly: boolean;
}

const tryDecode = <A>(
  decode: () => A,
): Effect.Effect<Either.Either<A, string>> =>
  Effect.either(
    Effect.try({
      try: decode,
      catch: (error) => describeCause(error),
    }),
  );

/** Create the store directory (and its parents), tagging a failure. */
export const ensureDirectory = (
  fs: FileSystem.FileSystem,
  directory: string,
): Effect.Effect<void, StoreError> =>
  fs.makeDirectory(directory, { recursive: true }).pipe(
    Effect.mapError(
      (cause) =>
        new StoreError({
          message: describeCause(cause),
          operation: "create",
          path: directory,
        }),
    ),
  );

const preserveCorrupt = (
  fs: FileSystem.FileSystem,
  path: string,
  reason: string,
): Effect.Effect<LoadedSnapshot, StoreError> =>
  Effect.gen(function* () {
    const moved = yield* Effect.either(quarantineSnapshot(fs, path));
    if (Either.isRight(moved)) {
      return {
        state: undefined,
        from: 0,
        stateError: `The dashboard snapshot could not be read because ${reason}. It was preserved at ${moved.right}.`,
        readOnly: false,
      };
    }
    return {
      state: undefined,
      from: 0,
      stateError: `The dashboard snapshot could not be read because ${reason}. The file could not be moved aside: ${moved.left.message}`,
      readOnly: true,
    };
  });

/**
 * Load the snapshot named by the manifest and verify its checksum. A
 * checksum-mismatched or unparseable snapshot is moved aside and surfaced; it
 * is never silently replaced.
 */
export const loadSnapshot = (
  fs: FileSystem.FileSystem,
  directory: string,
  manifest: StoreManifest,
): Effect.Effect<LoadedSnapshot, StoreError> =>
  Effect.gen(function* () {
    const missing: LoadedSnapshot = {
      state: undefined,
      from: 0,
      stateError: undefined,
      readOnly: false,
    };
    if (manifest.snapshotRevision <= 0) {
      return missing;
    }
    const path = snapshotPath(directory);
    const text = yield* readTextIfExists(fs, path);
    if (text === undefined) {
      return missing;
    }
    if (checksum(text) !== manifest.snapshotChecksum) {
      return yield* preserveCorrupt(fs, path, "its checksum did not match");
    }
    const decoded = yield* tryDecode(() => decodeSnapshot(text));
    if (Either.isLeft(decoded)) {
      return yield* preserveCorrupt(
        fs,
        path,
        `it could not be parsed (${decoded.left})`,
      );
    }
    return {
      state: { ...decoded.right, stateError: undefined, stateReadOnly: false },
      from: manifest.logOffset,
      stateError: undefined,
      readOnly: false,
    };
  });

/** Read the manifest, or an empty one plus a warning when it cannot be read. */
export const readManifest = (
  fs: FileSystem.FileSystem,
  directory: string,
  writer: string,
): Effect.Effect<
  { manifest: StoreManifest; stateError: string | undefined },
  StoreError
> =>
  Effect.gen(function* () {
    const text = yield* readTextIfExists(fs, manifestPath(directory));
    if (text === undefined) {
      return { manifest: emptyManifest(writer, 0, ""), stateError: undefined };
    }
    const decoded = yield* tryDecode(() => decodeManifest(text));
    if (Either.isRight(decoded)) {
      return { manifest: decoded.right, stateError: undefined };
    }
    return {
      manifest: emptyManifest(writer, 0, ""),
      stateError: `The store manifest could not be read (${decoded.left}).`,
    };
  });

/** How replay persists the manifest, and a snapshot when replay stopped. */
export interface PersistReplayInput {
  readonly fs: FileSystem.FileSystem;
  readonly directory: string;
  readonly base: StoreManifest;
  readonly loaded: boolean;
  readonly state: StoreState;
  readonly generation: number;
  readonly writer: string;
  readonly logOffset: number;
  readonly writePrefix: boolean;
  /** Reset the log offset (the log was moved aside), keeping the snapshot. */
  readonly resetLogOffset: boolean;
}

/**
 * Write the manifest after replay. When replay stopped at a bad log line, also
 * snapshot the good prefix so it is not re-applied, and reset the log offset
 * because the corrupt log was moved aside.
 */
export const persistReplay = (
  input: PersistReplayInput,
): Effect.Effect<StoreManifest, StoreError> =>
  Effect.gen(function* () {
    const {
      fs,
      directory,
      base,
      loaded,
      state,
      generation,
      writer,
      logOffset,
      writePrefix,
      resetLogOffset,
    } = input;
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    let snapshotRevision = loaded ? base.snapshotRevision : 0;
    let snapshotChecksum = loaded ? base.snapshotChecksum : "";
    let nextLogOffset = loaded ? base.logOffset : 0;
    if (writePrefix) {
      const text = encodeSnapshot(stateToSnapshot(state, writer, generation));
      yield* writeAtomic(fs, snapshotPath(directory), text);
      snapshotRevision = generation;
      snapshotChecksum = checksum(text);
    }
    if (writePrefix || resetLogOffset) {
      nextLogOffset = logOffset;
    }
    const manifest: StoreManifest = {
      version: MANIFEST_VERSION,
      generation,
      snapshotRevision,
      snapshotChecksum,
      logOffset: nextLogOffset,
      writer,
      updatedAt,
      imports: base.imports,
    };
    yield* writeAtomic(fs, manifestPath(directory), encodeManifest(manifest));
    return manifest;
  });
