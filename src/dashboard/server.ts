import { Context } from "@deepseek-ai/cordis";
import { createServer } from "node:http";
import type { Server } from "node:http";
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
import { createMemoryPersistence } from "./state-persistence.js";
import type { DashboardStatePersistence } from "./state-persistence.js";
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
  persistence: DashboardStatePersistence,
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
        persistence,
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
  persistence: DashboardStatePersistence,
): Effect.Effect<SandcastleDashboard, DashboardServerError> =>
  Effect.gen(function* () {
    const state = yield* startStatePlugin(lifecycle, runTask, persistence);
    const orchestration = yield* startOrchestrationPlugin(lifecycle);
    return createDashboard(lifecycle, state, orchestration);
  });

/**
 * Fork-local extras threaded into the dashboard server: a pre-bound HTTP
 * server (so the caller can take the process lock before serving), routes
 * matched ahead of the built-in table, and a hook that runs once the state and
 * orchestration plugins are live.
 */
export interface DashboardStartExtras {
  /** A server the caller already bound; the dashboard attaches to it. */
  readonly server?: Server;
  /** Routes matched before the built-in table. */
  readonly routes?: RequestLifecycle["extraRoutes"];
  /** Runs after the plugins start, with the live dashboard state. */
  readonly onReady?: (state: DashboardState) => void;
  /** Where the registry persists its state; defaults to process-local memory. */
  readonly persistence?: DashboardStatePersistence;
}

/** The runtime and fork-local extras a dashboard start runs with. */
export interface DashboardStartContext {
  /** The Effect runtime the dashboard composes on. */
  readonly runtime: DashboardRuntime;
  /** Fork-local extras; defaults to none. */
  readonly extras?: DashboardStartExtras;
}

export const startDashboardEffect = (
  options: DashboardStartOptions,
  runTask: (
    options: Parameters<DashboardState["trackRun"]>[0],
  ) => ReturnType<DashboardState["trackRun"]>,
  context: DashboardStartContext,
): Effect.Effect<SandcastleDashboard, DashboardServerError> =>
  Effect.gen(function* () {
    const { runtime, extras = {} } = context;
    const persistence = extras.persistence ?? createMemoryPersistence();
    const sessionId = globalThis.crypto.randomUUID();
    const ctx = new Context();
    const server = extras.server ?? createServer();
    const lifecycle = {
      ctx,
      options,
      sessionId,
      server,
      runtime,
      dashboard: {},
      ready: false,
      extraRoutes: extras.routes ?? [],
    };
    server.on("request", createRequestListener(lifecycle, runtime.runFork));
    if (extras.server === undefined) {
      yield* listen(server, options.port ?? 0);
    }
    const dashboard = yield* startPlugins(lifecycle, runTask, persistence);
    // Run the caller's hook as a typed effect, not a bare call: a hook that
    // throws must not surface as a defect after the dashboard has started, or
    // the caller sees a failure while the server and plugins leak. Close the
    // dashboard the hook was handed so the caller can retry from a clean slate.
    yield* Effect.try({
      try: () => extras.onReady?.(ctx.kilnDashboard),
      catch: asServerError,
    }).pipe(
      Effect.onError(() =>
        Effect.tryPromise({
          try: () => dashboard.close(),
          catch: asServerError,
        }).pipe(Effect.ignore),
      ),
    );
    return dashboard;
  });
