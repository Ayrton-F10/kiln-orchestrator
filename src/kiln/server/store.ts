import { NodeFileSystem } from "@effect/platform-node";
import { ManagedRuntime } from "effect";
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

const runtime = ManagedRuntime.make(NodeFileSystem.layer);

/**
 * Open one workspace's durable store under
 * `$XDG_DATA_HOME/kiln/server/workspaces/<id>/` (fallback `~/.local/share`).
 *
 * The store replays `state.json` (after verifying its checksum) and the
 * `events.jsonl` tail, truncating a partial final line. A corrupt snapshot is
 * moved aside and surfaced as `state.stateError`; it is never silently
 * replaced. Appends are fsynced and snapshotted every `snapshotEvery` events.
 *
 * The caller must hold the server's single-writer lock; this store does not
 * acquire one itself.
 */
export const createWorkspaceStore = (
  options: WorkspaceStoreOptions,
): Promise<WorkspaceStore> => runtime.runPromise(openStore(options, runtime));
