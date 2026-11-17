/* oxlint-disable eslint/max-lines-per-function, eslint/no-nested-ternary */
import { createServer } from "node:http";
import type { Server, ServerResponse } from "node:http";
import { Data, Effect, Runtime } from "effect";
import type { RunOptions, RunResult } from "../run.js";
import { createDashboardJj } from "./jj.js";
import { jjWorkspaceManagerService } from "../JjWorkspaceManager.js";
import { createRegistry } from "./registry.js";
import { handleRequest } from "./routes.js";
import { createTracker } from "./tracker.js";
import type { DashboardStartOptions, SandcastleDashboard } from "./types.js";

export type {
  DashboardEvent,
  DashboardRun,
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

const closeServer = (
  server: Server,
  clients: ReadonlySet<ServerResponse>,
): Effect.Effect<void, DashboardServerError> =>
  Effect.async((resume) => {
    for (const client of clients) {
      client.end();
    }
    server.close((error) => {
      resume(
        error === undefined
          ? Effect.void
          : Effect.fail(new DashboardServerError({ message: error.message })),
      );
    });
  });

export const startDashboardEffect = (
  options: DashboardStartOptions,
  runTask: (options: RunOptions) => Promise<RunResult>,
): Effect.Effect<SandcastleDashboard, DashboardServerError> =>
  Effect.gen(function* () {
    const registry = createRegistry(options.cwd);
    const detectedVcs =
      options.vcs === "git"
        ? "git"
        : options.vcs === "jj"
          ? "jj"
          : yield* jjWorkspaceManagerService(options.jjCommandRunner)
              .validate(options.cwd)
              .pipe(
                Effect.map(() => "jj" as const),
                Effect.orElseSucceed(() => "git" as const),
              );
    const jj = createDashboardJj(
      registry,
      options.jjCommandRunner,
      detectedVcs,
    );
    yield* jj.graph;
    const runtime = yield* Effect.runtime();
    const runFork = Runtime.runFork(runtime);
    const runPromise = Runtime.runPromise(runtime);
    const server = createServer((request, response) => {
      runFork(handleRequest({ request, response, registry, jj }));
    });
    yield* listen(server, options.port ?? 0);
    const address = server.address();
    const actualPort =
      typeof address === "object" && address !== null
        ? address.port
        : (options.port ?? 0);
    const trackRun = createTracker({
      registry,
      runTask,
      updateJj: (entry) => runPromise(jj.update(entry)),
      forkJjUpdate: (entry) => {
        runFork(jj.update(entry));
      },
      refreshGraph: () => runPromise(jj.graph).then(() => undefined),
      defaultJjCommandRunner: options.jjCommandRunner,
    });
    return {
      url: `http://127.0.0.1:${actualPort}/`,
      runs: registry.runs,
      createLoggingBridge: registry.createLoggingBridge,
      trackRun,
      publish: registry.publish,
      close: () => {
        registry.flush();
        return runPromise(closeServer(server, registry.clients));
      },
    };
  });
