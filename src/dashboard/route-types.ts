import type { FileSystem } from "@effect/platform";
import type { Effect } from "effect";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { JjError } from "../JjWorkspaceManager.js";
import type { DashboardOrchestration } from "./orchestration.js";
import type { DashboardState } from "./state.js";

/** What every dashboard HTTP handler receives. */
export interface RouteContext {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly state: DashboardState;
  readonly orchestration: DashboardOrchestration;
}

/** The common Effect shape of a dashboard route. */
export type RouteEffect = Effect.Effect<void, JjError, FileSystem.FileSystem>;

/** One dashboard HTTP route. */
export interface Route {
  readonly method: string;
  readonly matches: (url: URL) => boolean;
  readonly handle: (context: RouteContext, url: URL) => RouteEffect;
}
