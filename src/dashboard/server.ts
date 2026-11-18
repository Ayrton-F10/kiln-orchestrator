/* oxlint-disable eslint/complexity, eslint/max-lines-per-function, eslint/no-nested-ternary */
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

/** A tracked repository workspace. */
export interface DashboardWorkspace {
  readonly cwd: string;
  readonly label: string;
  readonly registry: ReturnType<typeof createRegistry>;
  readonly vcs: "git" | "jj";
  readonly jj: ReturnType<typeof createDashboardJj>;
  readonly trackRun: (
    options: RunOptions,
    label?: string,
  ) => Promise<RunResult>;
}

const makeWorkspace = (
  options: DashboardStartOptions,
  runTask: (options: RunOptions) => Promise<RunResult>,
  cwd: string,
  jjCommandRunner: DashboardStartOptions["jjCommandRunner"],
): Effect.Effect<DashboardWorkspace, DashboardServerError> =>
  Effect.gen(function* () {
    const registry = createRegistry(cwd);
    const detectedVcs =
      options.vcs === "git"
        ? "git"
        : options.vcs === "jj"
          ? "jj"
          : yield* jjWorkspaceManagerService(jjCommandRunner)
              .validate(cwd)
              .pipe(
                Effect.map(() => "jj" as const),
                Effect.orElseSucceed(() => "git" as const),
              );
    const jj = createDashboardJj(registry, jjCommandRunner, detectedVcs);
    yield* jj.graph;
    const runtime = yield* Effect.runtime();
    const runPromise = Runtime.runPromise(runtime);
    const trackRun = createTracker({
      registry,
      runTask,
      updateJj: (entry) => runPromise(jj.update(entry)),
      forkJjUpdate: (entry) => {
        Runtime.runFork(runtime)(jj.update(entry));
      },
      refreshGraph: () => runPromise(jj.graph).then(() => undefined),
      defaultJjCommandRunner: jjCommandRunner,
    });
    return {
      cwd,
      label: cwd.split("/").filter(Boolean).pop() ?? cwd,
      registry,
      vcs: detectedVcs,
      jj,
      trackRun,
    };
  });

export const startDashboardEffect = (
  options: DashboardStartOptions,
  runTask: (options: RunOptions) => Promise<RunResult>,
): Effect.Effect<SandcastleDashboard, DashboardServerError> =>
  Effect.gen(function* () {
    const workspaces = new Map<string, DashboardWorkspace>();
    const defaultCwd = options.cwd;
    const defaultWorkspace = yield* makeWorkspace(
      options,
      runTask,
      defaultCwd,
      options.jjCommandRunner,
    );
    workspaces.set(defaultCwd, defaultWorkspace);

    const runtime = yield* Effect.runtime();
    const runFork = Runtime.runFork(runtime);
    const runPromise = Runtime.runPromise(runtime);

    // Mutable reference filled in once the dashboard object is constructed.
    const dashboardRef: { current: SandcastleDashboard | undefined } = {
      current: undefined,
    };

    const server = createServer((request, response) => {
      runFork(
        handleRequest({
          request,
          response,
          workspaces,
          defaultCwd,
          dashboard: dashboardRef.current!,
          runFork,
          ensureWorkspace: (cwd: string) =>
            runPromise(getWorkspace(cwd)),
        }),
      );
    });
    yield* listen(server, options.port ?? 0);
    const address = server.address();
    const actualPort =
      typeof address === "object" && address !== null
        ? address.port
        : (options.port ?? 0);

    const getWorkspace = (
      cwd: string,
    ): Effect.Effect<DashboardWorkspace, DashboardServerError> => {
      const existing = workspaces.get(cwd);
      if (existing !== undefined) {
        return Effect.succeed(existing);
      }
      return makeWorkspace(options, runTask, cwd, options.jjCommandRunner).pipe(
        Effect.tap((ws) =>
          Effect.sync(() => {
            workspaces.set(cwd, ws);
          }),
        ),
      );
    };

    const trackRun = (
      runOptions: RunOptions,
      label?: string,
    ): Promise<RunResult> => {
      const cwd = runOptions.cwd ?? defaultCwd;
      const ws = workspaces.get(cwd);
      if (ws !== undefined) {
        return ws.trackRun(runOptions, label);
      }
      // Create workspace on demand
      return runPromise(getWorkspace(cwd)).then((ws) =>
        ws.trackRun(runOptions, label),
      );
    };

    const dashboard: SandcastleDashboard = {
      url: `http://127.0.0.1:${actualPort}/`,
      runs: defaultWorkspace.registry.runs,
      plans: defaultWorkspace.registry.plans,
      workspaces: new Map(
        [...workspaces.entries()].map(([k, v]) => [
          k,
          { cwd: v.cwd, label: v.label },
        ]),
      ),
      createLoggingBridge: defaultWorkspace.registry.createLoggingBridge,
      createStandaloneBridge: defaultWorkspace.registry.createStandaloneBridge,
      declarePlan: defaultWorkspace.registry.declarePlan,
      blockTask: defaultWorkspace.registry.blockTask,
      trackRun,
      publish: defaultWorkspace.registry.publish,
      addWorkspace: (cwd: string) =>
        runPromise(getWorkspace(cwd)).then(() => undefined),
      removeWorkspace: (cwd: string) => {
        if (cwd === defaultCwd) return Promise.resolve(false);
        const ws = workspaces.get(cwd);
        if (ws === undefined) return Promise.resolve(false);
        ws.registry.flush();
        workspaces.delete(cwd);
        return Promise.resolve(true);
      },
      close: () => {
        const allClients = new Set<ServerResponse>();
        for (const ws of workspaces.values()) {
          ws.registry.flush();
          for (const c of ws.registry.clients) allClients.add(c);
        }
        return runPromise(closeServer(server, allClients));
      },
    };
    dashboardRef.current = dashboard;
    return dashboard;
  });
