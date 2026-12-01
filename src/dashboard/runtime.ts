import type { FileSystem, HttpClient } from "@effect/platform";
import type { Effect } from "effect";

/** The services the dashboard is started with. */
export type DashboardServices = FileSystem.FileSystem | HttpClient.HttpClient;

/** A promise bridge onto the dashboard's Effect runtime. */
export interface DashboardRuntime {
  readonly runPromise: <A, E>(
    effect: Effect.Effect<A, E, DashboardServices>,
  ) => Promise<A>;
  readonly runFork: <A, E>(
    effect: Effect.Effect<A, E, DashboardServices>,
  ) => unknown;
}
