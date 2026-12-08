/**
 * Open one workspace's SQLite store.
 *
 * SQLite is the source of truth for dashboard state and orchestration history:
 * the database lives beside the server's lock file, uses WAL so readers never
 * block the single writer, and records every migration. Logs, diffs and
 * reports stay on disk; only their paths are stored.
 *
 * A database that cannot be read is moved aside as `store.corrupt-<stamp>.db`
 * and surfaced through `state.stateError`, never silently replaced.
 */

import { mkdir, rename } from "node:fs/promises";
import { dirname } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type {
  PersistedDashboardState,
  PersistedState,
} from "../../dashboard/state-persistence.js";
import { describeCause, StoreError } from "./errors.js";
import { applyEvent } from "./store-events.js";
import {
  backupDatabase,
  databaseExists,
  databasePath,
  databaseSidecars,
  isDatabaseHealthy,
  migrate,
  nowIso,
  openDatabase,
} from "./store-db.js";
import { resolveStoreDirectory } from "./store-paths.js";
import {
  createJobStore,
  loadPersistedState,
  readImports,
  readRevision,
  recordImport,
  writePersistedState,
} from "./store-sql.js";
import { emptyManifest } from "./store-types.js";
import type {
  StoreEvent,
  StoreManifest,
  StoreState,
  WorkspaceStore,
  WorkspaceStoreOptions,
} from "./store-types.js";

const toPersisted = (state: StoreState): PersistedState => ({
  version: state.version,
  generation: state.generation,
  writer: state.writer,
  runs: state.runs,
  plans: state.plans,
  launches: state.launches,
  orchestrationHistory: state.orchestrationHistory,
  history: state.history,
  graph: state.graph,
  activeOrchestrations: state.activeOrchestrations,
});

interface Quarantined {
  readonly path?: string;
  readonly error?: string;
}

/** Move a corrupt database and its sidecars aside, keeping their bytes. */
const quarantineDatabase = async (path: string): Promise<Quarantined> => {
  const stamp = nowIso().replaceAll(/[:.]/gu, "-");
  const destination = `${dirname(path)}/store.corrupt-${stamp}.db`;
  try {
    await rename(path, destination);
  } catch (error) {
    return { error: describeCause(error) };
  }
  await Promise.all(
    databaseSidecars(path).map((sidecar) =>
      rename(sidecar, `${destination}${sidecar.slice(path.length)}`).catch(
        () => undefined,
      ),
    ),
  );
  return { path: destination };
};

interface OpenedDatabase {
  readonly db: DatabaseSync;
  readonly stateError: string | undefined;
}

const openHealthyDatabase = (path: string): DatabaseSync => {
  const db = openDatabase(path);
  try {
    if (!isDatabaseHealthy(db)) {
      throw new Error("the database failed its integrity check");
    }
    migrate(db);
    return db;
  } catch (error) {
    try {
      db.close();
    } catch {
      // The original failure is the one to report.
    }
    throw error;
  }
};

const openDatabaseOrQuarantine = async (
  path: string,
): Promise<OpenedDatabase> => {
  if (!(await databaseExists(path))) {
    return { db: openHealthyDatabase(path), stateError: undefined };
  }
  try {
    return { db: openHealthyDatabase(path), stateError: undefined };
  } catch (error) {
    const reason = describeCause(error);
    const moved = await quarantineDatabase(path);
    if (moved.path === undefined) {
      throw new StoreError({
        message: `The workspace store could not be read (${reason}). The file could not be moved aside: ${moved.error ?? "unknown error"}`,
        operation: "open",
        path,
      });
    }
    return {
      db: openHealthyDatabase(path),
      stateError: `The workspace store could not be read (${reason}). It was preserved at ${moved.path}.`,
    };
  }
};

/** The mutable state one open store keeps between calls. */
interface StoreContext {
  readonly db: DatabaseSync;
  readonly directory: string;
  readonly workspaceId: string;
  readonly writer: string;
  state: StoreState;
  manifest: StoreManifest;
  closed: boolean;
}

const refresh = (context: StoreContext, next: PersistedState): void => {
  context.state = {
    ...next,
    stateError: context.state.stateError,
    stateReadOnly: context.state.stateReadOnly,
  };
  context.manifest = {
    ...context.manifest,
    generation: next.generation,
    snapshotRevision: next.generation,
    writer: next.writer,
    updatedAt: nowIso(),
  };
};

const writeState = (context: StoreContext, next: PersistedState): void => {
  writePersistedState(context.db, {
    workspaceId: context.workspaceId,
    state: next,
    ...(context.state.stateError === undefined
      ? {}
      : { stateError: context.state.stateError }),
    stateReadOnly: context.state.stateReadOnly,
  });
  refresh(context, next);
};

const appendEvent = async (
  context: StoreContext,
  event: StoreEvent,
): Promise<void> => {
  const folded = applyEvent(context.state, event);
  writeState(context, {
    ...toPersisted(folded),
    generation: context.state.generation + 1,
    writer: context.writer,
  });
};

const appendEvents = async (
  context: StoreContext,
  events: readonly StoreEvent[],
): Promise<void> => {
  if (events.length === 0) {
    return;
  }
  const folded = events.reduce<StoreState>(
    (state, event) => applyEvent(state, event),
    context.state,
  );
  writeState(context, {
    ...toPersisted(folded),
    generation: context.state.generation + events.length,
    writer: context.writer,
  });
};

const loadDashboardState = (
  context: StoreContext,
): PersistedDashboardState => {
  const loaded = loadPersistedState(context.db, context.workspaceId);
  refresh(context, loaded);
  return {
    state: loaded,
    stateError: context.state.stateError,
    stateReadOnly: context.state.stateReadOnly,
    revision: readRevision(context.db, context.workspaceId),
  };
};

const markImported = async (
  context: StoreContext,
  marker: string,
): Promise<void> => {
  recordImport(context.db, context.workspaceId, marker);
  const importedAt = nowIso();
  context.manifest = {
    ...context.manifest,
    updatedAt: importedAt,
    imports: { ...context.manifest.imports, [marker]: importedAt },
  };
};

const openContext = async (
  options: WorkspaceStoreOptions,
): Promise<StoreContext> => {
  const directory = resolveStoreDirectory(options);
  await mkdir(directory, { recursive: true });
  const { db, stateError } = await openDatabaseOrQuarantine(
    databasePath(directory),
  );
  const { workspaceId, writer } = options;
  const persisted = loadPersistedState(db, workspaceId);
  const state: StoreState = {
    ...persisted,
    writer: persisted.writer === "" ? writer : persisted.writer,
    stateError,
    stateReadOnly: false,
  };
  return {
    db,
    directory,
    workspaceId,
    writer,
    state,
    manifest: {
      ...emptyManifest(writer, state.generation, nowIso()),
      snapshotRevision: state.generation,
      imports: readImports(db, workspaceId),
    },
    closed: false,
  };
};

/** Open one workspace's SQLite store, creating or migrating it as needed. */
export const openStore = async (
  options: WorkspaceStoreOptions,
): Promise<WorkspaceStore> => {
  const context = await openContext(options);
  const { db, directory, workspaceId } = context;
  return {
    get directory() {
      return directory;
    },
    get state() {
      return context.state;
    },
    get manifest() {
      return context.manifest;
    },
    jobs: createJobStore(db, workspaceId),
    append: (event) => appendEvent(context, event),
    appendMany: (events) => appendEvents(context, events),
    snapshot: async () => {
      db.exec("PRAGMA wal_checkpoint(PASSIVE)");
    },
    markImported: (marker) => markImported(context, marker),
    hasImported: (marker) => context.manifest.imports[marker] !== undefined,
    loadDashboardState: () => loadDashboardState(context),
    saveDashboardState: (next) => {
      writeState(context, next);
    },
    revision: () => readRevision(db, workspaceId),
    backup: async (destination) => {
      backupDatabase(db, destination);
    },
    close: async () => {
      if (context.closed) {
        return;
      }
      context.closed = true;
      db.close();
    },
  };
};
