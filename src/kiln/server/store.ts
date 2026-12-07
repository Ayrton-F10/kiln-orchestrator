import { openStore } from "./store-open.js";
import type { WorkspaceStore, WorkspaceStoreOptions } from "./store-types.js";

export {
  importLegacyDashboardState,
  LEGACY_IMPORT_MARKER,
} from "./legacy-import.js";
export type {
  LegacyImportResult,
  LegacyImportStatus,
} from "./legacy-import.js";
export type {
  StoredRun,
  StoreEvent,
  StoreManifest,
  StoreState,
  WorkspaceStore,
  WorkspaceStoreOptions,
} from "./store-types.js";

/**
 * Open one workspace's durable SQLite store under
 * `$XDG_DATA_HOME/kiln/server/workspaces/<id>/` (fallback `~/.local/share`).
 *
 * The store is the source of truth for dashboard state and orchestration
 * history. It uses WAL with a busy timeout and applies versioned migrations; a
 * database that cannot be read is moved aside and surfaced as
 * `state.stateError`, never silently replaced. The caller must hold the
 * server's single-writer lock; this store does not acquire one itself.
 */
export const createWorkspaceStore = async (
  options: WorkspaceStoreOptions,
): Promise<WorkspaceStore> => openStore(options);
