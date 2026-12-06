import { FileSystem } from "@effect/platform";
import { Config, DateTime, Effect, Option } from "effect";
import type { ManagedRuntime } from "effect";
import { describeCause, StoreError } from "./errors.js";
import { applyEvent, encodeEvent } from "./store-events.js";
import {
  checksum,
  encodeManifest,
  encodeSnapshot,
  stateToSnapshot,
} from "./store-files.js";
import { appendLine, writeAtomic } from "./store-io.js";
import {
  eventsPath,
  manifestPath,
  snapshotPath,
  storeDirectory,
} from "./store-paths.js";
import { replayStore } from "./store-replay.js";
import type { ReplayedStore } from "./store-replay.js";
import { MANIFEST_VERSION } from "./store-types.js";
import type {
  StoreEvent,
  StoreManifest,
  StoreState,
  WorkspaceStore,
  WorkspaceStoreOptions,
} from "./store-types.js";

const DEFAULT_SNAPSHOT_EVERY = 64;

interface AppendInput {
  readonly directory: string;
  readonly writer: string;
  readonly state: StoreState;
  readonly manifest: StoreManifest;
  readonly event: StoreEvent;
}

interface SnapshotInput {
  readonly directory: string;
  readonly writer: string;
  readonly state: StoreState;
  readonly imports: Readonly<Record<string, string>>;
  /** Complete log lines folded into this snapshot (its physical log offset). */
  readonly logOffset: number;
}

interface MarkerInput {
  readonly directory: string;
  readonly manifest: StoreManifest;
  readonly marker: string;
}

const resolveDirectory = (
  options: WorkspaceStoreOptions,
): Effect.Effect<string, StoreError> => {
  const { workspaceId, dataHome, home } = options;
  const resolve = (dataHomeValue: string | undefined) =>
    Effect.try({
      try: () =>
        storeDirectory({ workspaceId, dataHome: dataHomeValue, home }),
      catch: (error) =>
        error instanceof StoreError
          ? error
          : new StoreError({
              message: describeCause(error),
              operation: "path",
            }),
    });
  return Effect.gen(function* () {
    if (dataHome !== undefined) {
      return yield* resolve(dataHome);
    }
    const xdg = Option.getOrUndefined(
      yield* Config.option(Config.string("XDG_DATA_HOME")).pipe(
        Effect.orElseSucceed(() => Option.none()),
      ),
    );
    return yield* resolve(xdg);
  });
};

const appendEvent = (
  input: AppendInput,
): Effect.Effect<
  { state: StoreState; manifest: StoreManifest },
  StoreError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const { directory, writer, state, manifest, event } = input;
    const fs = yield* FileSystem.FileSystem;
    yield* appendLine(fs, eventsPath(directory), encodeEvent(event));
    const generation = state.generation + 1;
    const nextState: StoreState = {
      ...applyEvent(state, event),
      generation,
      writer,
    };
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    const nextManifest: StoreManifest = {
      ...manifest,
      generation,
      writer,
      updatedAt,
    };
    yield* writeAtomic(fs, manifestPath(directory), encodeManifest(nextManifest));
    return { state: nextState, manifest: nextManifest };
  });

const snapshotStore = (
  input: SnapshotInput,
): Effect.Effect<
  StoreManifest | undefined,
  StoreError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const { directory, writer, state, imports, logOffset } = input;
    if (state.stateReadOnly) {
      return undefined;
    }
    const fs = yield* FileSystem.FileSystem;
    const { generation } = state;
    const text = encodeSnapshot(stateToSnapshot(state, writer, generation));
    yield* writeAtomic(fs, snapshotPath(directory), text);
    const manifest: StoreManifest = {
      version: MANIFEST_VERSION,
      generation,
      snapshotRevision: generation,
      snapshotChecksum: checksum(text),
      logOffset,
      writer,
      updatedAt: DateTime.formatIso(yield* DateTime.now),
      imports,
    };
    yield* writeAtomic(fs, manifestPath(directory), encodeManifest(manifest));
    return manifest;
  });

const writeImportMarker = (
  input: MarkerInput,
): Effect.Effect<StoreManifest, StoreError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { directory, manifest, marker } = input;
    const fs = yield* FileSystem.FileSystem;
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    const next: StoreManifest = {
      ...manifest,
      updatedAt,
      imports: { ...manifest.imports, [marker]: updatedAt },
    };
    yield* writeAtomic(fs, manifestPath(directory), encodeManifest(next));
    return next;
  });

interface StoreRefs {
  state: StoreState;
  manifest: StoreManifest;
  sinceSnapshot: number;
  /** Complete log lines on disk; the next snapshot's log offset. */
  lineCount: number;
}

interface MethodInput {
  readonly directory: string;
  readonly writer: string;
  readonly runtime: ManagedRuntime.ManagedRuntime<FileSystem.FileSystem, never>;
  readonly refs: StoreRefs;
}

const makeSnapshot = (input: MethodInput): (() => Promise<void>) => {
  const { directory, writer, runtime, refs } = input;
  return () =>
    runtime
      .runPromise(
        snapshotStore({
          directory,
          writer,
          state: refs.state,
          imports: refs.manifest.imports,
          logOffset: refs.lineCount,
        }),
      )
      .then((next) => {
        if (next !== undefined) {
          refs.manifest = next;
          refs.sinceSnapshot = 0;
        }
        return undefined;
      });
};

interface AppendMethodInput extends MethodInput {
  readonly snapshot: () => Promise<void>;
  readonly snapshotEvery: number;
}

const makeAppend = (
  input: AppendMethodInput,
): ((event: StoreEvent) => Promise<void>) => {
  const { directory, writer, runtime, refs, snapshot, snapshotEvery } = input;
  return (event) =>
    runtime
      .runPromise(
        appendEvent({
          directory,
          writer,
          state: refs.state,
          manifest: refs.manifest,
          event,
        }),
      )
      .then((next) => {
        refs.state = next.state;
        refs.manifest = next.manifest;
        refs.sinceSnapshot += 1;
        refs.lineCount += 1;
        if (refs.sinceSnapshot >= snapshotEvery) {
          return snapshot();
        }
        return undefined;
      });
};

const makeMarkImported = (
  input: MethodInput,
): ((marker: string) => Promise<void>) => {
  const { directory, runtime, refs } = input;
  return (marker) =>
    runtime
      .runPromise(
        writeImportMarker({ directory, manifest: refs.manifest, marker }),
      )
      .then((next) => {
        refs.manifest = next;
        return undefined;
      });
};

interface MakeStoreInput {
  readonly directory: string;
  readonly writer: string;
  readonly replayed: ReplayedStore;
  readonly snapshotEvery: number;
  readonly runtime: ManagedRuntime.ManagedRuntime<FileSystem.FileSystem, never>;
}

const makeWorkspaceStore = (input: MakeStoreInput): WorkspaceStore => {
  const { directory, writer, replayed, snapshotEvery, runtime } = input;
  const refs: StoreRefs = {
    state: replayed.state,
    manifest: replayed.manifest,
    sinceSnapshot: replayed.sinceSnapshot,
    lineCount: replayed.lineCount,
  };
  const snapshot = makeSnapshot({ directory, writer, runtime, refs });
  const append = makeAppend({
    directory,
    writer,
    runtime,
    refs,
    snapshot,
    snapshotEvery,
  });
  const markImported = makeMarkImported({ directory, writer, runtime, refs });
  return {
    directory,
    get state() {
      return refs.state;
    },
    get manifest() {
      return refs.manifest;
    },
    append,
    snapshot,
    markImported,
    hasImported: (marker) => refs.manifest.imports[marker] !== undefined,
  };
};

/** Replay a workspace's store and expose its single-writer calls. */
export const openStore = (
  options: WorkspaceStoreOptions,
  runtime: ManagedRuntime.ManagedRuntime<FileSystem.FileSystem, never>,
): Effect.Effect<WorkspaceStore, StoreError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { writer, snapshotEvery = DEFAULT_SNAPSHOT_EVERY } = options;
    const directory = yield* resolveDirectory(options);
    const replayed = yield* replayStore(directory, writer);
    return makeWorkspaceStore({
      directory,
      writer,
      replayed,
      snapshotEvery,
      runtime,
    });
  });
