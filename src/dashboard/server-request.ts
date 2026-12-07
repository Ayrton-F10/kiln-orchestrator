import type { Context } from "@deepseek-ai/cordis";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { admitDashboardBridge } from "./dsh-bridge.js";
import type { DashboardOrchestration } from "./orchestration.js";
import {
  dashboardSessionHeader,
  dashboardSessionPath,
} from "./orchestration-recovery.js";
import { handleRequest } from "./routes.js";
import type { Route } from "./route-types.js";
import type { DashboardRuntime } from "./runtime.js";
import type { DashboardState } from "./state.js";
import type { DashboardStartOptions, SandcastleDashboard } from "./types.js";

/** Mutable lifecycle shared by the dashboard server and its request listener. */
export interface RequestLifecycle {
  readonly ctx: Context & {
    readonly kilnDashboard: DashboardState;
    readonly kilnOrchestration: DashboardOrchestration;
  };
  readonly options: DashboardStartOptions;
  readonly sessionId: string;
  readonly server: Server;
  readonly runtime: DashboardRuntime;
  readonly dashboard: { current?: SandcastleDashboard };
  /** Routes matched before the built-in table; undefined means none. */
  readonly extraRoutes?: readonly Route[];
  ready: boolean;
  closing?: Promise<void>;
}

export const createRequestListener = (
  lifecycle: RequestLifecycle,
  runFork: DashboardRuntime["runFork"],
) => {
  const { ctx, options, sessionId } = lifecycle;
  return (request: IncomingMessage, response: ServerResponse): void => {
    if (request.method === "GET" && request.url === dashboardSessionPath) {
      if (request.headers[dashboardSessionHeader] === sessionId) {
        response.writeHead(204, { [dashboardSessionHeader]: sessionId }).end();
      } else {
        response.writeHead(404).end();
      }
      return;
    }
    if (!lifecycle.ready) {
      response.writeHead(503).end();
      return;
    }
    if (!admitDashboardBridge(request, response, options.dshBridgeToken)) {
      return;
    }
    runFork(
      handleRequest(
        {
          request,
          response,
          state: ctx.kilnDashboard,
          orchestration: ctx.kilnOrchestration,
        },
        lifecycle.extraRoutes ?? [],
      ),
    );
  };
};
