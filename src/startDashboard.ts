import { FetchHttpClient } from "@effect/platform";
import { NodeFileSystem } from "@effect/platform-node";
import { Layer, ManagedRuntime } from "effect";
import type {
  DashboardStartOptions,
  SandcastleDashboard,
} from "./dashboard/types.js";
import {
  mergeStateError,
  workspaceIdFor,
} from "./kiln/server/bootstrap-support.js";
import {
  createWorkspaceStore,
  importLegacyDashboardState,
} from "./kiln/server/store.js";
import type { WorkspaceStore } from "./kiln/server/store.js";
import { createStorePersistence } from "./kiln/server/store-persistence.js";

import { run } from "./kiln/adapters/run.js";

const runtime = ManagedRuntime.make(
  Layer.merge(NodeFileSystem.layer, FetchHttpClient.layer),
);

/** Open the embedded dashboard's SQLite store and import legacy state once. */
const openEmbeddedStore = async (cwd: string): Promise<WorkspaceStore> => {
  const store = await createWorkspaceStore({
    workspaceId: workspaceIdFor(cwd),
    writer: `kiln-dashboard-${String(process.pid)}`,
  });
  await importLegacyDashboardState(store, cwd);
  return store;
};

/**
 * Start the local dashboard and track runs through its registry.
 *
 * This is the dashboard's promise-based entry point: the whole server runs on
 * the Effect runtime below, so the dashboard code composes Effects and never
 * provides layers itself. Its registry persists through an embedded SQLite
 * store, so it never writes `.sandcastle/dashboard-state.json`.
 */
export const startDashboard = (
  options: DashboardStartOptions,
): Promise<SandcastleDashboard> =>
  Promise.all([
    import("./dashboard/server.js"),
    openEmbeddedStore(options.cwd),
  ]).then(([{ startDashboardEffect }, store]) => {
    const persistence = createStorePersistence({
      initial: { cwd: options.cwd, store },
      open: openEmbeddedStore,
    });
    return runtime.runPromise(
      startDashboardEffect(options, run, {
        runtime,
        extras: {
          persistence,
          onReady: (state) => {
            // A quarantined store is surfaced through the dashboard state the
            // UI reads, the same way the owned server does, so a corrupt store
            // in the embedded path is never silently replaced.
            const storeError = store.state.stateError;
            const workspace = state.getWorkspace(options.cwd);
            if (storeError !== undefined && workspace !== undefined) {
              workspace.registry.stateError = mergeStateError(
                workspace.registry.stateError,
                storeError,
              );
            }
          },
        },
      }),
    );
  });
