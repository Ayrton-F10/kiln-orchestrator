import { Effect, Runtime } from "effect";

import type { RunOptions, RunResult } from "../kiln/adapters/run.js";

import { createDashboardJj } from "./jj.js";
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
