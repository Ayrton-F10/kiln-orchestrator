import { FetchHttpClient } from "@effect/platform";
import { NodeFileSystem } from "@effect/platform-node";
import { Layer, ManagedRuntime } from "effect";

export type { FileSystem } from "@effect/platform";

/**
 * The runtime the bootstrap server and its dashboard plugins run on. It mirrors
 * `startDashboard`'s runtime — the host filesystem and an HTTP client — so the
 * dashboard code composes Effects and never provides layers itself.
 */
export const serverRuntime = ManagedRuntime.make(
  Layer.merge(NodeFileSystem.layer, FetchHttpClient.layer),
);
