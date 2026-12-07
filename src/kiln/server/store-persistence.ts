/**
 * A dashboard persistence backed by one SQLite store per workspace.
 *
 * The owned server opens the default workspace's store itself, before it takes
 * the lock, and passes it as `initial`; any later workspace is opened on
 * demand. The embedded dashboard has no initial store, so every workspace is
 * opened when its registry is prepared.
 */

import type {
  DashboardStatePersistence,
  PersistedState,
} from "../../dashboard/state-persistence.js";
import type { WorkspaceStore } from "./store-types.js";

/** Options for a store-backed dashboard persistence. */
export interface StorePersistenceOptions {
  /** The already-open default workspace store, when the caller owns one. */
  readonly initial?: {
    readonly cwd: string;
    readonly store: WorkspaceStore;
  };
  /** Open and import a store for another workspace. */
  readonly open: (cwd: string) => Promise<WorkspaceStore>;
}

interface StoreRegistry {
  readonly stores: Map<string, WorkspaceStore>;
  readonly opening: Map<string, Promise<WorkspaceStore>>;
  readonly open: (cwd: string) => Promise<WorkspaceStore>;
}

const requireStore = (
  registry: StoreRegistry,
  cwd: string,
): WorkspaceStore => {
  const store = registry.stores.get(cwd);
  if (store === undefined) {
    throw new Error(
      `The workspace store for ${JSON.stringify(cwd)} has not been opened.`,
    );
  }
  return store;
};

const prepareStore = async (
  registry: StoreRegistry,
  cwd: string,
): Promise<void> => {
  if (registry.stores.has(cwd)) {
    return;
  }
  const pending = registry.opening.get(cwd);
  if (pending !== undefined) {
    await pending;
    return;
  }
  const opened = registry.open(cwd).then((store) => {
    registry.stores.set(cwd, store);
    return store;
  });
  registry.opening.set(cwd, opened);
  try {
    await opened;
  } finally {
    registry.opening.delete(cwd);
  }
};

const closeStores = async (registry: StoreRegistry): Promise<void> => {
  const open = [...registry.stores.values()];
  registry.stores.clear();
  await Promise.all(open.map(async (store) => store.close()));
};

/** Build a persistence that maps each workspace cwd to its SQLite store. */
export const createStorePersistence = (
  options: StorePersistenceOptions,
): DashboardStatePersistence => {
  const registry: StoreRegistry = {
    stores: new Map(),
    opening: new Map(),
    open: options.open,
  };
  if (options.initial !== undefined) {
    registry.stores.set(options.initial.cwd, options.initial.store);
  }
  return {
    prepare: (cwd) => prepareStore(registry, cwd),
    load: (cwd) => requireStore(registry, cwd).loadDashboardState(),
    save: (cwd, state: PersistedState) => {
      requireStore(registry, cwd).saveDashboardState(state);
    },
    revision: (cwd) => registry.stores.get(cwd)?.revision(),
    close: () => closeStores(registry),
  };
};
