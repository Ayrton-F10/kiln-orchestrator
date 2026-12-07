/**
 * Import a workspace's legacy `.sandcastle/dashboard-state.json` into the
 * server's durable store, once.
 *
 * The file was written by the pre-server dashboard. On the first start for a
 * workspace, the server copies it to a timestamped backup and appends its runs,
 * plans, orchestration history (with tags), launches, dashboard event log and
 * work graph to the store. The original file is never written or removed. A
 * malformed file is preserved and returned as an error, while the store still
 * opens, and is not recorded as imported, so repairing it lets a later start
 * import it.
 *
 * `activeOrchestrations` is deliberately not imported: it names the live
 * process that owns each orchestration, which cannot survive a restart, and the
 * store has no event for it. Leaving it empty is the correct post-restart
 * state, so recovery treats those orchestrations as stopped.
 */

import { FileSystem } from "@effect/platform";
import { NodeFileSystem } from "@effect/platform-node";
import { DateTime, Effect, Either, ManagedRuntime } from "effect";
import { dirname, join } from "node:path";
import {
  describeStateError,
  parsePersistedState,
} from "../../dashboard/state-format.js";
import type { PersistedState } from "../../dashboard/state-format.js";
import { describeCause, StoreError } from "./errors.js";
import { legacyEvents, pendingEvents } from "./legacy-import-events.js";
import { rehydrateDashboardEvent } from "./store-events.js";
import type { StoreEvent, WorkspaceStore } from "./store-types.js";

/** The directory the legacy dashboard state lives in, under the workspace cwd. */
const LEGACY_STATE_DIR = ".sandcastle";
/** The legacy dashboard state's file name. */
const LEGACY_STATE_FILE = "dashboard-state.json";
/** The name a legacy backup starts with: `dashboard-state.backup-`. */
const LEGACY_BACKUP_PREFIX = `${LEGACY_STATE_FILE.replace(/\.json$/u, "")}.backup-`;
/** The import-once marker recorded in the store's manifest. */
export const LEGACY_IMPORT_MARKER = "legacy-dashboard-state";

/** How a legacy import ended. */
export type LegacyImportStatus =
  | "imported"
  | "already-imported"
  | "missing"
  | "failed";

/** The outcome of importing a workspace's legacy dashboard state. */
export interface LegacyImportResult {
  /** What happened: imported, already done, no file, or a read failure. */
  readonly status: LegacyImportStatus;
  /** The backup taken before import, when a legacy file was present. */
  readonly backup?: string;
  /** Why a malformed legacy file could not be imported. */
  readonly error?: string;
}

const runtime = ManagedRuntime.make(NodeFileSystem.layer);

const legacyStatePath = (cwd: string): string =>
  join(cwd, LEGACY_STATE_DIR, LEGACY_STATE_FILE);

const importError =
  (operation: string, path: string) =>
  (cause: unknown): StoreError =>
    new StoreError({ message: describeCause(cause), operation, path });

/** Whether two byte arrays hold the same bytes. */
const bytesEqual = (left: Uint8Array, right: Uint8Array): boolean => {
  if (left.length !== right.length) {
    return false;
  }
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }
  return true;
};

/** An existing backup whose bytes match `source`, if the directory holds one. */
const findIdenticalBackup = (
  fs: FileSystem.FileSystem,
  path: string,
  source: Uint8Array,
): Effect.Effect<string | undefined, StoreError> =>
  Effect.gen(function* () {
    const directory = dirname(path);
    const entries = yield* fs
      .readDirectory(directory)
      .pipe(Effect.orElseSucceed((): readonly string[] => []));
    const candidates = entries
      .filter(
        (name) =>
          name.startsWith(LEGACY_BACKUP_PREFIX) && name.endsWith(".json"),
      )
      .toSorted();
    for (const name of candidates) {
      const candidate = join(directory, name);
      const bytes = yield* fs
        .readFile(candidate)
        .pipe(Effect.orElseSucceed((): Uint8Array | undefined => undefined));
      if (bytes !== undefined && bytesEqual(bytes, source)) {
        return candidate;
      }
    }
    return undefined;
  });

/**
 * Copy the legacy file aside as `dashboard-state.backup-<stamp>.json`.
 *
 * The copy is taken before the file is parsed, so a malformed file is
 * preserved too. When a backup with identical bytes already exists, that backup
 * is reused instead of writing another, so retrying an import of an unchanged
 * file does not accumulate copies.
 */
const backupLegacyState = (
  fs: FileSystem.FileSystem,
  path: string,
): Effect.Effect<string, StoreError> =>
  Effect.gen(function* () {
    const source = yield* fs
      .readFile(path)
      .pipe(Effect.mapError(importError("import-backup", path)));
    const existing = yield* findIdenticalBackup(fs, path, source);
    if (existing !== undefined) {
      return existing;
    }
    const now = yield* DateTime.now;
    const stamp = DateTime.formatIso(now).replaceAll(/[:.]/gu, "-");
    const destination = join(
      dirname(path),
      `${LEGACY_BACKUP_PREFIX}${stamp}.json`,
    );
    yield* fs
      .copy(path, destination)
      .pipe(Effect.mapError(importError("import-backup", path)));
    return destination;
  });

/**
 * Parse the legacy file's text into a persisted state.
 *
 * The dashboard event log's timestamps are revived into `Date`s, the same way
 * the store revives a log tail, so an event the store cannot read fails the
 * import as malformed instead of landing half-decoded.
 */
const decodeLegacyState = (text: string): PersistedState => {
  const state = parsePersistedState(JSON.parse(text));
  return {
    ...state,
    history: state.history.map((event) => rehydrateDashboardEvent(event)),
  };
};

/** Parse the legacy file's text, or its readable error. */
const parseLegacyState = (
  text: string,
): Effect.Effect<PersistedState, string> =>
  Effect.try({
    try: () => decodeLegacyState(text),
    catch: (cause) => describeStateError(cause),
  });

const appendEvents = (
  store: WorkspaceStore,
  events: readonly StoreEvent[],
): Effect.Effect<void, StoreError> =>
  Effect.forEach(
    events,
    (event) =>
      Effect.tryPromise({
        try: () => store.append(event),
        catch: importError("import-append", store.directory),
      }),
    { discard: true },
  );

const markImported = (store: WorkspaceStore): Effect.Effect<void, StoreError> =>
  Effect.tryPromise({
    try: () => store.markImported(LEGACY_IMPORT_MARKER),
    catch: importError("import-marker", store.directory),
  });

const importEffect = (
  store: WorkspaceStore,
  cwd: string,
): Effect.Effect<LegacyImportResult, StoreError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    if (store.hasImported(LEGACY_IMPORT_MARKER)) {
      return { status: "already-imported" };
    }
    const fs = yield* FileSystem.FileSystem;
    const path = legacyStatePath(cwd);
    const present = yield* fs
      .exists(path)
      .pipe(Effect.orElseSucceed(() => false));
    if (!present) {
      return { status: "missing" };
    }
    // Copy the file aside before parsing it, so a malformed file is preserved
    // too. An unchanged file reuses its existing backup.
    const backup = yield* backupLegacyState(fs, path);
    const text = yield* fs
      .readFileString(path)
      .pipe(Effect.mapError(importError("import-read", path)));
    const parsed = yield* parseLegacyState(text).pipe(Effect.either);
    if (Either.isLeft(parsed)) {
      // Deliberately no marker: a malformed file is not imported, so once the
      // user repairs it a later start still imports it. Only a completed
      // import records the marker.
      return { status: "failed", backup, error: parsed.left };
    }
    yield* appendEvents(
      store,
      pendingEvents(store, legacyEvents(parsed.right)),
    );
    yield* markImported(store);
    return { status: "imported", backup };
  });

/**
 * Import a workspace's legacy dashboard state into the store, once.
 *
 * Reads `<cwd>/.sandcastle/dashboard-state.json`, copies it to a timestamped
 * backup, and appends its runs, plans, orchestration history (with tags),
 * launches, dashboard event log and work graph to the store. Its
 * `activeOrchestrations` owners are not imported: they name live processes that
 * cannot survive a restart, and an empty map is the correct post-restart state.
 * When a backup with identical bytes already exists it is reused, so repeat
 * imports of an unchanged file do not add copies. The original file is left in
 * place. A completed import is recorded with the `legacy-dashboard-state`
 * marker, so a second call is a no-op; the events already in the store are
 * skipped by their stable identity, so an import that failed partway can be
 * retried without duplicating them. A missing file returns `missing`. A
 * malformed one is preserved, returned as `failed` with its `error`, and does
 * not stop the store opening; because no marker is written, repairing the file
 * lets a later call import it.
 */
export const importLegacyDashboardState = (
  store: WorkspaceStore,
  cwd: string,
): Promise<LegacyImportResult> => runtime.runPromise(importEffect(store, cwd));
