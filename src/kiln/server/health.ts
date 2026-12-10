/**
 * The Kiln server's `GET /api/health` route. It is the identity a discovery
 * probe and a client read to decide whether the advertised server is still the
 * one they expect: the process id a probe compares, the version, the start
 * generation and the workspaces the dashboard currently hosts.
 */

import { Effect } from "effect";
import { json } from "../../dashboard/http.js";
import type { Route, RouteContext } from "../../dashboard/route-types.js";
import type { JobMetrics, JobService } from "./job-service-types.js";

/** One workspace the server currently serves. */
export interface HealthWorkspace {
  readonly cwd: string;
  readonly label: string;
}

/** The identity and reachable workspaces a healthy server reports. */
export interface ServerHealthPayload {
  readonly pid: number;
  readonly version: string;
  readonly generation: number;
  /** Workspace root the server owns; jobs run only in it. */
  readonly workspace: string;
  readonly workspaces: readonly HealthWorkspace[];
  /** Job counts, workers and the live lease, for health checks and metrics. */
  readonly jobs: JobMetrics;
}

/** What the health route needs to know about the running server. */
export interface HealthRouteOptions {
  readonly version: string;
  readonly generation: number;
  /** Workspace root the server owns; jobs run only in it. */
  readonly workspace: string;
  /** The job service whose counts and lease are reported. */
  readonly jobs: JobService;
}

const payload = (
  context: RouteContext,
  options: HealthRouteOptions,
): ServerHealthPayload => ({
  pid: process.pid,
  version: options.version,
  generation: options.generation,
  workspace: options.workspace,
  // Narrow to the identity the route documents, rather than handing the
  // serialized list of workspace objects to an unauthenticated probe.
  workspaces: [...context.state.listWorkspaces().values()].map(
    (workspace): HealthWorkspace => ({
      cwd: workspace.cwd,
      label: workspace.label,
    }),
  ),
  jobs: options.jobs.metrics(),
});

/** The health route, matched ahead of the dashboard's built-in route table. */
export const healthRoute = (options: HealthRouteOptions): Route => ({
  method: "GET",
  matches: (url) => url.pathname === "/api/health",
  handle: (context) =>
    Effect.sync(() => {
      json(context.response, 200, payload(context, options));
    }),
});
