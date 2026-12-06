import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import type { StoreError } from "./errors.js";
import { applyEvent } from "./store-events.js";
import { decodeLogEvents, quarantineLog, readLogLines } from "./store-log.js";
import {
  ensureDirectory,
  loadSnapshot,
  persistReplay,
  readManifest,
} from "./store-snapshot.js";
import { emptyStoreState } from "./store-types.js";
import type { StoreEvent, StoreManifest, StoreState } from "./store-types.js";

/** The state a fresh replay produces. */
export interface ReplayedStore {
  readonly state: StoreState;
  readonly manifest: StoreManifest;
  readonly sinceSnapshot: number;
  /** Complete log lines after partial-tail repair; the next snapshot's logOffset. */
  readonly lineCount: number;
}

/** The parts of a loaded snapshot a replay needs. */
interface SnapshotView {
  readonly state: StoreState | undefined;
  readonly stateError: string | undefined;
  readonly readOnly: boolean;
}

interface RecoverInput {
  readonly snapshot: SnapshotView;
  readonly events: readonly StoreEvent[];
  readonly generation: number;
  readonly writer: string;
  readonly stateError: string | undefined;
}

const recoveredState = (input: RecoverInput): StoreState => ({
  ...input.events.reduce(applyEvent, input.snapshot.state ?? emptyStoreState()),
  generation: input.generation,
  writer: input.writer,
  stateError: input.stateError,
  stateReadOnly: input.snapshot.readOnly,
});

interface ErrorInput {
  readonly read: { readonly stateError: string | undefined };
  readonly snapshot: { readonly stateError: string | undefined };
  readonly decoded: { readonly stateError: string | undefined };
  readonly log: {
    readonly lines: readonly string[];
    readonly stateError: string | undefined;
  };
  readonly loaded: boolean;
  readonly start: number;
}

/** The most severe read problem, or undefined when the store is clean. */
const recoveryError = (input: ErrorInput): string | undefined => {
  const { read, snapshot, decoded, log, loaded, start } = input;
  const shortLog =
    loaded && start > log.lines.length
      ? "The event log is shorter than the snapshot it is paired with."
      : undefined;
  return (
    read.stateError ??
    snapshot.stateError ??
    decoded.stateError ??
    log.stateError ??
    shortLog
  );
};

interface Recovered {
  readonly base: StoreManifest;
  readonly state: StoreState;
  readonly loaded: boolean;
  readonly start: number;
  readonly consumed: number;
  readonly generation: number;
  readonly lineCount: number;
  /** Set when a complete log line stopped replay. */
  readonly corruptLog: boolean;
}

const recover = (
  fs: FileSystem.FileSystem,
  directory: string,
  writer: string,
): Effect.Effect<Recovered, StoreError> =>
  Effect.gen(function* () {
    const read = yield* readManifest(fs, directory, writer);
    const snapshot = yield* loadSnapshot(fs, directory, read.manifest);
    const log = yield* readLogLines(fs, directory);
    const loaded = snapshot.state !== undefined;
    const start = loaded ? snapshot.from : 0;
    const decoded = decodeLogEvents(log.lines.slice(start));
    const corruptLog = decoded.stateError !== undefined && !snapshot.readOnly;
    const generation =
      (loaded ? read.manifest.snapshotRevision : 0) + decoded.consumed;
    return {
      base: read.manifest,
      state: recoveredState({
        snapshot,
        events: decoded.events,
        generation,
        writer,
        stateError: recoveryError({
          read,
          snapshot,
          decoded,
          log,
          loaded,
          start,
        }),
      }),
      loaded,
      start,
      consumed: decoded.consumed,
      generation,
      lineCount: corruptLog ? 0 : log.lines.length,
      corruptLog,
    };
  });

/**
 * Replay one workspace's store: load the snapshot, verify its checksum, then
 * fold in the log tail. A torn final line is truncated. A snapshot whose
 * checksum mismatches is preserved and surfaced, never silently replaced. A
 * complete log line that cannot be read stops replay there: the good prefix is
 * snapshotted, the whole log is moved aside as `events.corrupt-<stamp>.jsonl`,
 * and the error is surfaced, so nothing is silently dropped or re-applied.
 */
export const replayStore = (
  directory: string,
  writer: string,
): Effect.Effect<ReplayedStore, StoreError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* ensureDirectory(fs, directory);
    const recovered = yield* recover(fs, directory, writer);
    const manifest = yield* persistReplay({
      fs,
      directory,
      base: recovered.base,
      loaded: recovered.loaded,
      state: recovered.state,
      generation: recovered.generation,
      writer,
      logOffset: recovered.corruptLog
        ? 0
        : recovered.start + recovered.consumed,
      writePrefix: recovered.corruptLog && recovered.generation > 0,
      resetLogOffset: recovered.corruptLog,
    });
    // Move the log aside only after the prefix snapshot and its manifest are
    // durable. A crash between the two now leaves the log replayable beside
    // the new snapshot, instead of a snapshot with no log.
    if (recovered.corruptLog) {
      yield* quarantineLog(fs, directory);
    }
    return {
      state: recovered.state,
      manifest,
      sinceSnapshot: recovered.generation - manifest.snapshotRevision,
      lineCount: recovered.lineCount,
    };
  });
