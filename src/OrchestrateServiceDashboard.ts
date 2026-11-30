import { Effect } from "effect";
import type { SandcastleDashboard } from "./dashboard/types.js";
import type {
  OrchestrateConfig,
  OrchestrateError,
} from "./orchestrate/index.js";
import type { OrchestrateRepoOptions } from "./OrchestrateServicePrepare.js";
import { attempt } from "./OrchestrateServiceShared.js";
import { suspendSignalShutdown } from "./shutdownRegistry.js";

export const openDashboard = (
  options: OrchestrateRepoOptions,
  config: OrchestrateConfig,
): Effect.Effect<SandcastleDashboard, OrchestrateError> => {
  if (options.dashboard !== undefined) {
    return Effect.succeed(options.dashboard);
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
