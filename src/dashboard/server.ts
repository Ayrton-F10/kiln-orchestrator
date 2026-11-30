import { randomUUID } from "node:crypto";
import { Context } from "@deepseek-ai/cordis";
import { createServer } from "node:http";
import { Effect } from "effect";
import { DashboardOrchestration } from "./orchestration.js";
import type { DashboardRuntime } from "./runtime.js";
import type { DashboardServerError } from "./server-transport.js";
import {
  asServerError,
  boundPort,
  closeServer,
  listen,
} from "./server-transport.js";
import { createRequestListener } from "./server-request.js";
import type { RequestLifecycle } from "./server-request.js";
import { DashboardState } from "./state.js";
import type { DashboardStartOptions, SandcastleDashboard } from "./types.js";

export type {
  DashboardEvent,
  DashboardRun,
  Issue,
  SandcastleDashboard,
} from "./types.js";

interface Disposable {
  readonly dispose: () => Promise<void>;
}

const dispose = (target: Disposable): void => {
  target.dispose().catch(() => undefined);
};

const createDashboard = (
  lifecycle: RequestLifecycle,
  state: Disposable,
  orchestration: Disposable,
): SandcastleDashboard => {
  const { runtime, options, server } = lifecycle;
  const dashboard = lifecycle.ctx.kilnDashboard.dashboard(
    `http://127.0.0.1:${String(boundPort(server, options.port ?? 0))}/`,
    () => {
      if (lifecycle.closing !== undefined) {
        return lifecycle.closing;
      }
      lifecycle.ready = false;
      lifecycle.closing = Promise.all([
        runtime.runPromise(closeServer(server)),
        orchestration.dispose(),
      ])
        .then(() => undefined)
        .finally(() => {
          void state.dispose();
        });
      return lifecycle.closing;
    },
  );
  lifecycle.dashboard.current = dashboard;
  lifecycle.ready = true;
  return dashboard;
};

const startStatePlugin = (
  lifecycle: RequestLifecycle,
  runTask: (
    options: Parameters<DashboardState["trackRun"]>[0],
  ) => ReturnType<DashboardState["trackRun"]>,
) =>
  Effect.gen(function* () {
    const { ctx, options, runtime, sessionId } = lifecycle;
    const state = ctx.plugin(
      DashboardState.plugin({
        options,
        runTask,
        owner: {
          pid: process.pid,
          port: boundPort(lifecycle.server, options.port ?? 0),
          sessionId,
        },
        runtime,
      }),
    );
    yield* Effect.tryPromise({
      try: () => Promise.resolve(state),
      catch: asServerError,
    }).pipe(
      Effect.onError(() =>
        Effect.sync(() => {
          dispose(state);
          void runtime
            .runPromise(closeServer(lifecycle.server))
            .catch(() => undefined);
        }),
      ),
    );
    return state;
  });

const startOrchestrationPlugin = (lifecycle: RequestLifecycle) => {
  const orchestration = lifecycle.ctx.plugin(DashboardOrchestration, () => {
    const dashboard = lifecycle.dashboard.current;
    if (dashboard === undefined) {
      throw new Error("The dashboard has not started yet.");
    }
    return dashboard;
  });
  return Effect.tryPromise({
    try: () => Promise.resolve(orchestration),
    catch: asServerError,
  }).pipe(
    Effect.map(() => orchestration),
    Effect.onError(() =>
      Effect.sync(() => {
        dispose(orchestration);
      }),
    ),
  );
};

const startPlugins = (
  lifecycle: RequestLifecycle,
  runTask: (
    options: Parameters<DashboardState["trackRun"]>[0],
  ) => ReturnType<DashboardState["trackRun"]>,
): Effect.Effect<SandcastleDashboard, DashboardServerError> =>
  Effect.gen(function* () {
    const state = yield* startStatePlugin(lifecycle, runTask);
    const orchestration = yield* startOrchestrationPlugin(lifecycle);
    return createDashboard(lifecycle, state, orchestration);
  });

export const startDashboardEffect = (
  options: DashboardStartOptions,
  runTask: (
    options: Parameters<DashboardState["trackRun"]>[0],
  ) => ReturnType<DashboardState["trackRun"]>,
  runtime: DashboardRuntime,
): Effect.Effect<SandcastleDashboard, DashboardServerError> =>
  Effect.gen(function* () {
    const sessionId = randomUUID();
    const ctx = new Context();
    const server = createServer();
    const lifecycle = {
      ctx,
      options,
      sessionId,
      server,
      runtime,
      dashboard: {},
      ready: false,
    };
    server.on("request", createRequestListener(lifecycle, runtime.runFork));
    yield* listen(server, options.port ?? 0);
    return yield* startPlugins(lifecycle, runTask);
  });
