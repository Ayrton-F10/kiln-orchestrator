import { FetchHttpClient } from "@effect/platform";
import { NodeFileSystem } from "@effect/platform-node";
import { Layer, ManagedRuntime } from "effect";
import type {
  DashboardStartOptions,
  SandcastleDashboard,
} from "./dashboard/types.js";
import { run } from "./run.js";

const runtime = ManagedRuntime.make(
  Layer.merge(NodeFileSystem.layer, FetchHttpClient.layer),
);

/**
 * Start the local dashboard and track runs through its registry.
 *
 * This is the dashboard's promise-based entry point: the whole server runs on
 * the Effect runtime below, so the dashboard code composes Effects and never
 * provides layers itself.
 */
export const startDashboard = (
  options: DashboardStartOptions,
): Promise<SandcastleDashboard> =>
  import("./dashboard/server.js").then(({ startDashboardEffect }) =>
    runtime.runPromise(startDashboardEffect(options, run, { runtime })),
  );
