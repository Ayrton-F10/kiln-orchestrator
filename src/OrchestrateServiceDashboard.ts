import { Effect } from "effect";
import type { SandcastleDashboard } from "./dashboard/types.js";
import { OrchestrateError } from "./orchestrate/index.js";
import type { OrchestrateConfig } from "./orchestrate/index.js";

import type { OrchestrateRepoOptions } from "./OrchestrateServicePrepare.js";
import { attempt } from "./OrchestrateServiceShared.js";
import { suspendSignalShutdown } from "./kiln/adapters/lifecycle.js";

/**
 * Start or reuse the local Kiln server and drive it through the remote client.
 * The orchestration still runs here; the server owns the state and the UI. A
 * server this process started is closed when the dashboard closes; a reused
 * one is left running.
 */
const startRemoteDashboard = (
  options: OrchestrateRepoOptions,
  config: OrchestrateConfig,
): Effect.Effect<SandcastleDashboard, OrchestrateError> =>
  Effect.gen(function* () {
    const { startServer } = yield* attempt(
      "Could not load the Kiln server",
      () => import("./kiln/server/bootstrap.js"),
    );
    const { readServerEntry } = yield* attempt(
      "Could not load the server discovery",
      () => import("./kiln/server/discovery.js"),
    );
    const { createRemoteDashboard } = yield* attempt(
      "Could not load the dashboard client",
      () => import("./kiln/client/dashboard.js"),
    );
    const server = yield* attempt("Could not start the Kiln server", () =>
      startServer({
        cwd: options.cwd,
        vcs: config.vcs,
        ...(config.port === undefined ? {} : { port: config.port }),
      }),
    );
    const entry = yield* attempt(
      "Could not read the server discovery entry",
      () => readServerEntry(),
    );
    if (entry === undefined) {
      return yield* new OrchestrateError({
        message: "The Kiln server did not publish a discovery entry.",
      });
    }
    const dashboard = createRemoteDashboard({
      url: entry.url,
      token: entry.token,
      cwd: options.cwd,
      vcs: config.vcs,
    });
    return {
      ...dashboard,
      close: () =>
        dashboard.flush().then(() => {
          if (server.reused) {
            return undefined;
          }
          return server.close();
        }),
    };
  });

export const openDashboard = (
  options: OrchestrateRepoOptions,
  config: OrchestrateConfig,
): Effect.Effect<SandcastleDashboard, OrchestrateError> => {
  if (options.dashboard !== undefined) {
    return Effect.succeed(options.dashboard);
  }
  if (!config.local) {
    return startRemoteDashboard(options, config);
  }
  return attempt("Could not start the dashboard", () =>
    import("./startDashboard.js").then(({ startDashboard }) =>
      startDashboard({
        cwd: options.cwd,
        vcs: config.vcs,
        ...(config.port === undefined ? {} : { port: config.port }),
      }),
    ),
  );
};

export interface InterruptHooks {
  readonly waitForInterrupt: Effect.Effect<void>;
  readonly onInterrupt: () => void;
  readonly restoreSignalShutdown: (() => void) | undefined;
}

export const installInterrupts = (params: {
  readonly options: OrchestrateRepoOptions;
  readonly dashboard: SandcastleDashboard;
  readonly controller: AbortController;
}): InterruptHooks => {
  const { options, dashboard, controller } = params;
  let interrupted = false;
  let resolveInterrupt: (() => void) | undefined;
  const onInterrupt = () => {
    interrupted = true;
    void dashboard.close().catch(() => undefined);
    controller.abort();
    resolveInterrupt?.();
  };
  const waitForInterrupt: Effect.Effect<void> = Effect.async((resume) => {
    if (interrupted) {
      resume(Effect.void);
      return;
    }
    resolveInterrupt = () => {
      resume(Effect.void);
    };
  });
  // Sandboxes and worktrees register shared shutdown listeners that exit on
  // SIGINT. Suspend that exit while we own the dashboard so our handler can
  // abort the run, close the dashboard and print the summary first.
  const restoreSignalShutdown =
    options.dashboard === undefined ? suspendSignalShutdown() : undefined;
  if (options.dashboard === undefined) {
    process.on("SIGINT", onInterrupt);
    process.on("SIGTERM", onInterrupt);
  }
  return { waitForInterrupt, onInterrupt, restoreSignalShutdown };
};
