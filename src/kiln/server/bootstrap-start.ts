/**
 * The owned half of the server bootstrap: open the workspace store and the
 * dashboard, register discovery, poll the lock heartbeat, and stop cleanly.
 */

import { DateTime, Duration, Effect, Fiber } from "effect";
import { startDashboardEffect } from "../../dashboard/server.js";
import type { SandcastleDashboard } from "../../dashboard/server.js";

import { run } from "../adapters/run.js";

import { dashboardExtras } from "./bootstrap-dashboard.js";
import {
  dashboardOptions,
  storeOptions,
  workspaceIdFor,
} from "./bootstrap-support.js";
import type {
  LossReporter,
  OwnedStart,
  StartError,
} from "./bootstrap-types.js";
import {
  clearDiscoveryIfOwned,
  describeCause,
  openWorkspaceStore,
  refreshServerLock,
  releaseServerLock,
  ServerBootstrapError,
  writeDiscovery,
} from "./lifecycle.js";
import type { WorkspaceStore } from "./lifecycle.js";

import { startJobs } from "./bootstrap-jobs.js";
import type { JobService } from "./bootstrap-jobs.js";

import { serverRuntime } from "./runtime.js";
import type { FileSystem } from "./runtime.js";

import { createStorePersistence } from "./store-persistence.js";

/** A dashboard, store and heartbeat this process owns. */
export interface StartedOwned {
  readonly dashboard: SandcastleDashboard;
  readonly store: WorkspaceStore;
  readonly jobs: JobService;
  readonly heartbeat: Fiber.RuntimeFiber<void>;
}

/**
 * Close a started dashboard and its plugins, tolerating a double close. The
 * dashboard owns the pre-bound HTTP server, so closing it also unbinds the
 * socket the caller bound; the store shares no handle of its own.
 */
const closeDashboard = (dashboard: SandcastleDashboard): Effect.Effect<void> =>
  Effect.tryPromise({
    try: () => dashboard.close(),
    catch: (cause) =>
      new ServerBootstrapError({
        message: `Could not close the dashboard: ${describeCause(cause)}`,
      }),
  }).pipe(Effect.ignore);

/** How many times a failing heartbeat refresh is retried before giving up. */
const HEARTBEAT_REFRESH_ATTEMPTS = 4;

/** Base delay between heartbeat refresh retries; it grows with each attempt. */
const HEARTBEAT_RETRY_BASE_MS = 100;

/** The result of one heartbeat tick, once its transient failures are retried. */
type HeartbeatOutcome =
  | { readonly kind: "refreshed" }
  | { readonly kind: "lost"; readonly message: string };

/**
 * Refresh the lock, retrying a transient failure with backoff rather than
 * masking it as a successful refresh. A definitive `"lost"` — another server's
 * token now owns the lock — is returned at once. When the refresh still cannot
 * be completed after the attempts, the server can no longer prove it owns the
 * store, so the outcome is a loss: stop serving rather than run on blind while
 * silently owning a store that may have moved to another server.
 */
const refreshHeartbeat = (input: {
  readonly directory: string;
  readonly token: string;
}): Effect.Effect<HeartbeatOutcome, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    let failure: string | undefined;
    for (let attempt = 0; attempt < HEARTBEAT_REFRESH_ATTEMPTS; attempt += 1) {
      if (attempt > 0) {
        yield* Effect.sleep(Duration.millis(HEARTBEAT_RETRY_BASE_MS * attempt));
      }
      const result = yield* refreshServerLock({
        dataDir: input.directory,
        token: input.token,
      }).pipe(Effect.either);
      if (result._tag === "Right") {
        return result.right === "lost"
          ? {
              kind: "lost" as const,
              message: "Another server took over the store lock.",
            }
          : { kind: "refreshed" as const };
      }
      failure = result.left.message;
    }
    return {
      kind: "lost" as const,
      message: `Could not refresh the store lock: ${failure ?? "unknown error"}`,
    };
  });

const pollHeartbeat = (input: {
  readonly directory: string;
  readonly token: string;
  readonly intervalMs: number;
  readonly dashboard: StartedOwned["dashboard"];
  readonly lost: LossReporter;
}): Effect.Effect<void, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    while (true) {
      yield* Effect.sleep(Duration.millis(input.intervalMs));
      const outcome = yield* refreshHeartbeat({
        directory: input.directory,
        token: input.token,
      });
      if (outcome.kind === "lost") {
        // The lock is no longer ours: another server took it, or it could no
        // longer be refreshed so ownership can no longer be proved. Stop
        // serving rather than keep a dashboard alive that may no longer own
        // the store, and report the loss so the caller can observe it. Do not
        // touch the lock or the discovery entry when a new owner holds them.
        yield* closeDashboard(input.dashboard);
        yield* Effect.sync(() => {
          input.lost.report(outcome.message);
        });
        return;
      }
    }
  });

const stopServer = (input: {
  readonly dashboard: StartedOwned["dashboard"];
  readonly jobs: JobService;
  readonly heartbeat: StartedOwned["heartbeat"];
  readonly directory: string;
  readonly token: string;
}): Effect.Effect<void, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    yield* Fiber.interrupt(input.heartbeat);
    // Stop workers before the dashboard and the store they publish to.
    yield* Effect.promise(() => input.jobs.close());
    yield* closeDashboard(input.dashboard);
    yield* releaseServerLock({
      dataDir: input.directory,
      token: input.token,
    }).pipe(Effect.ignore);
    // Only clear the discovery entry this server wrote: a successor that took
    // over in the same process shares our pid, so the token is what tells the
    // entries apart.
    yield* clearDiscoveryIfOwned(input.token);
  });

/** Open the owned workspace store, its persistence and the dashboard. */
const prepareOwned = (input: OwnedStart) =>
  Effect.gen(function* () {
    const { options, server, port, dataHome, workspaceId } = input;
    const store = yield* openWorkspaceStore(
      storeOptions(options, workspaceId, dataHome),
    );
    const jobs = yield* startJobs({ options, store });
    const persistence = createStorePersistence({
      initial: { cwd: options.cwd, store },
      open: (cwd) =>
        serverRuntime.runPromise(
          openWorkspaceStore({
            ...storeOptions(options, workspaceIdFor(cwd), dataHome),
            cwd,
          }),
        ),
    });
    const dashboard = yield* startDashboardEffect(
      dashboardOptions(options, port),
      run,
      {
        runtime: serverRuntime,
        extras: dashboardExtras({
          server,
          cwd: options.cwd,
          version: input.version,
          generation: input.generation,
          token: input.token,
          store,
          persistence,
          jobs,
          ...(options.jobEventKeepAliveMs === undefined
            ? {}
            : { jobEventKeepAliveMs: options.jobEventKeepAliveMs }),
        }),
      },
    );
    return { dashboard, store, jobs };
  });

export const startOwned = (
  input: OwnedStart,
): Effect.Effect<StartedOwned, StartError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { directory } = input;
    const { dashboard, store, jobs } = yield* prepareOwned(input);
    // The dashboard now owns the HTTP server and its plugins. If registering
    // discovery or forking the heartbeat fails, stop it here, before the
    // caller releases the lock, so no orphaned dashboard believes it still
    // owns the store.
    const heartbeat = yield* Effect.gen(function* () {
      yield* writeDiscovery({
        url: dashboard.url,
        pid: process.pid,
        token: input.token,
        generation: input.generation,
        startedAt: DateTime.formatIso(DateTime.unsafeNow()),
        version: input.version,
      });
      return yield* Effect.forkDaemon(
        pollHeartbeat({
          directory,
          token: input.token,
          intervalMs: input.options.heartbeatMs ?? 20_000,
          dashboard,
          lost: input.lost,
        }),
      );
    }).pipe(Effect.onError(() => closeDashboard(dashboard)));
    return { dashboard, store, jobs, heartbeat };
  });

/**
 * Build the owned handle's `close`. It is memoized so concurrent callers await
 * one shutdown: a second close returns the first call's promise instead of
 * running `stopServer` again and racing to clear the lock and the discovery
 * entry the first call already handled.
 */
export const closeStarted = (input: {
  readonly started: StartedOwned;
  readonly directory: string;
  readonly token: string;
}): (() => Promise<void>) => {
  let closing: Promise<void> | undefined;
  return () => {
    closing ??= serverRuntime.runPromise(
      stopServer({
        dashboard: input.started.dashboard,
        jobs: input.started.jobs,
        heartbeat: input.started.heartbeat,
        directory: input.directory,
        token: input.token,
      }),
    );
    return closing;
  };
};
