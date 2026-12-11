/**
 * The fork-local extras one bound dashboard start runs with: the health route,
 * the token-authenticated ingest routes, and the hook that surfaces a
 * quarantined store in the dashboard state.
 */

import type { Server } from "node:http";
import type { DashboardStartExtras } from "../../dashboard/server.js";
import type { DashboardStatePersistence } from "../../dashboard/state-persistence.js";
import type { WorkspaceStore } from "./lifecycle.js";
import { mergeStateError } from "./bootstrap-support.js";
import { healthRoute } from "./health.js";
import { ingestRoutes } from "./ingest.js";
import { jobRoutes } from "./job-routes.js";
import { jobUiRoutes } from "./job-ui-routes.js";
import type { JobService } from "./job-service-types.js";

export const dashboardExtras = (input: {
  readonly server: Server;
  readonly cwd: string;
  readonly version: string;
  readonly generation: number;
  readonly token: string;
  readonly store: WorkspaceStore;
  readonly persistence: DashboardStatePersistence;
  readonly jobs: JobService;
  /** Idle interval before the job event stream writes an SSE comment. */
  readonly jobEventKeepAliveMs?: number;
}): DashboardStartExtras => ({
  server: input.server,
  routes: [
    healthRoute({
      version: input.version,
      generation: input.generation,
      workspace: input.cwd,
      jobs: input.jobs,
    }),
    ...ingestRoutes({ token: input.token }),
    ...jobUiRoutes({ service: input.jobs }),
    ...jobRoutes({
      service: input.jobs,
      token: input.token,
      ...(input.jobEventKeepAliveMs === undefined
        ? {}
        : { keepAliveMs: input.jobEventKeepAliveMs }),
    }),
  ],
  persistence: input.persistence,
  onReady: (state) => {
    // A quarantined store is surfaced through the dashboard state the UI
    // reads, so a corrupt store is never silently replaced.
    const storeError = input.store.state.stateError;
    const workspace = state.getWorkspace(input.cwd);
    if (storeError !== undefined && workspace !== undefined) {
      workspace.registry.stateError = mergeStateError(
        workspace.registry.stateError,
        storeError,
      );
    }
  },
});
