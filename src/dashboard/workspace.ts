import { Effect, Runtime } from "effect";

import type { RunOptions, RunResult } from "../kiln/adapters/run.js";

import { createDashboardJj } from "./jj.js";
import { isOrchestrationRunning } from "./launch.js";
import type { DashboardOwner } from "./orchestration-recovery.js";
import { createRegistry } from "./registry.js";
import type { DashboardRegistry } from "./registry-types.js";
import type { DashboardStatePersistence } from "./state-persistence.js";
import { createTracker } from "./tracker.js";
import type { DashboardStartOptions } from "./types.js";
import { jjWorkspaceManagerService } from "../kiln/jj/service.js";
import type { JjCommandRunnerOption } from "../kiln/jj/service.js";

/** A repository directory and the session that owns it. */
export interface WorkspaceTarget {
  readonly cwd: string;
  readonly owner: DashboardOwner;
  readonly persistence: DashboardStatePersistence;
}

/** A tracked repository workspace. */
export interface DashboardWorkspace {
  readonly cwd: string;
  readonly label: string;
  readonly registry: DashboardRegistry;
  readonly vcs: "git" | "jj";
  readonly jj: ReturnType<typeof createDashboardJj>;
  readonly trackRun: (
    options: RunOptions,
    label?: string,
  ) => Promise<RunResult>;
}

/** What happened when a workspace removal was requested. */
export type RemoveWorkspaceResult =
  | { readonly status: "removed" }
  | { readonly status: "not-found" }
  | { readonly status: "default" }
  | { readonly status: "conflict"; readonly error: string }
  | { readonly status: "failed"; readonly error: string };

const removalConflict = (
  cwd: string,
  registry: DashboardWorkspace["registry"],
): string | undefined => {
  if (isOrchestrationRunning(cwd) || registry.activeOrchestrations.size > 0) {
    return "An orchestration is running in this workspace. Abort it before removing the workspace.";
  }
  const running = [...registry.runs.values()].some(
    (run) => run.status === "running",
  );
  return running
    ? "A run is running in this workspace. Abort it before removing the workspace."
    : undefined;
};

const stopWorkspace = (workspace: DashboardWorkspace): void => {
  workspace.registry.shutdown();
  for (const client of workspace.registry.clients) {
    client.end();
  }
};

/** Remove one workspace after checking for active work and saving its state. */
export const removeWorkspace = (input: {
  readonly cwd: string;
  readonly defaultCwd: string;
  readonly workspaces: Map<string, DashboardWorkspace>;
  readonly knownWorkspaces: Map<string, DashboardWorkspace>;
}): Promise<RemoveWorkspaceResult> => {
  const { cwd, defaultCwd, workspaces, knownWorkspaces } = input;
  if (cwd === defaultCwd) {
    return Promise.resolve({ status: "default" });
  }
  const workspace = workspaces.get(cwd);
  if (workspace === undefined) {
    return Promise.resolve({ status: "not-found" });
  }
  const conflict = removalConflict(cwd, workspace.registry);
  if (conflict !== undefined) {
    return Promise.resolve({ status: "conflict", error: conflict });
  }
  if (!workspace.registry.flush()) {
    return Promise.resolve({
      status: "failed",
      error: "Could not save workspace state before removal.",
    });
  }
  stopWorkspace(workspace);
  workspaces.delete(cwd);
  knownWorkspaces.delete(cwd);
  return workspace.registry.displayIds
    .ready()
    .then(() => ({ status: "removed" as const }));
};

const detectVcs = (
  options: DashboardStartOptions,
  cwd: string,
  runner: JjCommandRunnerOption | undefined,
): Effect.Effect<"git" | "jj"> => {
  if (options.vcs !== undefined) {
    return Effect.succeed(options.vcs);
  }
  return jjWorkspaceManagerService(runner)
    .validate(cwd)
    .pipe(
      Effect.map(() => "jj" as const),
      Effect.orElseSucceed(() => "git" as const),
    );
};

const workspaceLabel = (cwd: string): string => {
  const segments = cwd.split("/").filter((part) => part !== "");
  return segments.at(-1) ?? cwd;
};

/** Open one repository as a dashboard workspace. */
export const makeWorkspace = (
  options: DashboardStartOptions,
  runTask: (options: RunOptions) => Promise<RunResult>,
  workspace: WorkspaceTarget,
): Effect.Effect<DashboardWorkspace> =>
  Effect.gen(function* () {
    const { cwd, owner, persistence } = workspace;
    const { jjCommandRunner } = options;
    if (persistence.prepare !== undefined) {
      yield* Effect.promise(
        () => persistence.prepare?.(cwd) ?? Promise.resolve(),
      );
    }
    const registry = yield* createRegistry(cwd, owner, persistence);
    const detectedVcs = yield* detectVcs(options, cwd, jjCommandRunner);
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
      label: workspaceLabel(cwd),
      registry,
      vcs: detectedVcs,
      jj,
      trackRun,
    };
  });
