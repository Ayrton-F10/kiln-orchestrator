/* oxlint-disable eslint/complexity, eslint/max-lines-per-function, eslint/no-nested-ternary */
import { randomUUID } from "node:crypto";
import { Context } from "@deepseek-ai/cordis";
import type { Server } from "node:http";
import { DashboardState } from "./state.js";
import { DashboardOrchestration } from "./orchestration.js";
import { admitDashboardBridge } from "./dsh-bridge.js";
import { createServer } from "node:http";
import { Data, Effect, Runtime } from "effect";
import type { RunOptions, RunResult } from "../run.js";
import {
  dashboardSessionHeader,
  dashboardSessionPath,
} from "./orchestration-recovery.js";
import { handleRequest } from "./routes.js";
import type { DashboardStartOptions, SandcastleDashboard } from "./types.js";

export type {
  DashboardEvent,
  DashboardRun,
  Issue,
  SandcastleDashboard,
} from "./types.js";

class DashboardServerError extends Data.TaggedError("DashboardServerError")<{
  readonly message: string;
}> {}

const listen = (
  server: Server,
  port: number,
): Effect.Effect<Server, DashboardServerError> =>
  Effect.async((resume) => {
    const onError = (error: Error): void => {
      resume(Effect.fail(new DashboardServerError({ message: error.message })));
    };
    server.once("error", onError);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", onError);
      resume(Effect.succeed(server));
    });
  });

const closeServer = (server: Server): Promise<void> =>
  new Promise((resolve, reject) => {
    server.close((error) => {
      if (error === undefined) resolve();
      else reject(error);
    });
    // Clients can be holding SSE streams open through dsh when Kiln stops.
    server.closeAllConnections();
  });

export const startDashboardEffect = (
  options: DashboardStartOptions,
  runTask: (options: RunOptions) => Promise<RunResult>,
): Effect.Effect<SandcastleDashboard, DashboardServerError> =>
  Effect.gen(function* () {
    const sessionId = randomUUID();
    const runtime = yield* Effect.runtime();
    const runFork = Runtime.runFork(runtime);
    const ctx = new Context();
    let ready = false;
    let dashboard: SandcastleDashboard;
    const server = createServer((request, response) => {
      if (request.method === "GET" && request.url === dashboardSessionPath) {
        if (request.headers[dashboardSessionHeader] === sessionId) {
          response
            .writeHead(204, { [dashboardSessionHeader]: sessionId })
            .end();
        } else {
          response.writeHead(404).end();
        }
        return;
      }
      if (!ready) {
        response.writeHead(503).end();
        return;
      }
      if (!admitDashboardBridge(request, response, options.dshBridgeToken))
        return;
      runFork(
        handleRequest({
          request,
          response,
          state: ctx.kilnDashboard,
          orchestration: ctx.kilnOrchestration,
        }),
      );
    });
    yield* listen(server, options.port ?? 0);
    const address = server.address();
    const port =
      typeof address === "object" && address !== null
        ? address.port
        : (options.port ?? 0);
    const owner = { pid: process.pid, port, sessionId };
    return yield* Effect.tryPromise({
      try: async () => {
        const state = ctx.plugin(
          DashboardState.plugin(options, runTask, owner),
        );
        try {
          await state;
          const orchestration = ctx.plugin(
            DashboardOrchestration,
            () => dashboard,
          );
          try {
            await orchestration;
            let closing: Promise<void> | undefined;
            dashboard = ctx.kilnDashboard.dashboard(
              `http://127.0.0.1:${port}/`,
              () => {
                if (closing !== undefined) return closing;
                ready = false;
                const transportClosed = closeServer(server);
                closing = Promise.all([
                  transportClosed,
                  orchestration.dispose(),
                ])
                  .then(() => undefined)
                  .finally(() => state.dispose());
                return closing;
              },
            );
            ready = true;
            return dashboard;
          } catch (error) {
            await orchestration.dispose();
            throw error;
          }
        } catch (error) {
          await state.dispose();
          await closeServer(server);
          throw error;
        }
      },
      catch: (error) =>
        new DashboardServerError({
          message: error instanceof Error ? error.message : String(error),
        }),
    });
  });
