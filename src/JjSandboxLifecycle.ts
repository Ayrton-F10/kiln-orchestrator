import { Effect } from "effect";
import { WorktreeError } from "./errors.js";
import type { SandboxError } from "./errors.js";
import {
  JjWorkspaceManager,
  jjWorkspaceManagerService,
} from "./JjWorkspaceManager.js";
import type {
  JjError,
  JjWorkspace,
  JjWorkspaceManagerService,
} from "./JjWorkspaceManager.js";
import { runOnSandboxReadyHooks } from "./sandboxSetup.js";
import type { SandboxService } from "./SandboxFactory.js";
import type {
  SandboxContext,
  SandboxLifecycleOptions,
  SandboxLifecycleResult,
} from "./SandboxLifecycle.js";
import type { Display } from "./Display.js";

const mapJjError = <A>(
  effect: Effect.Effect<A, JjError>,
): Effect.Effect<A, WorktreeError> =>
  effect.pipe(
    Effect.mapError((error) => new WorktreeError({ message: error.message })),
  );

interface JjFinishOptions<A> {
  readonly options: SandboxLifecycleOptions;
  readonly manager: JjWorkspaceManagerService;
  readonly workspaceName?: string;
  readonly path: string;
  readonly baseHead: string;
  readonly result: A;
}

const finishHead = <A>({
  options: _options,
  manager,
  result,
  path,
}: JjFinishOptions<A>): Effect.Effect<
  SandboxLifecycleResult<A>,
  SandboxError
> =>
  Effect.gen(function* () {
    const changes = yield* mapJjError(manager.getChanges("@", path));
    return {
      result,
      branch: "@",
      commits: [],
      changes,
      hasConflicts: changes.some((change) => change.conflict),
    };
  });

const finishBookmark = <A>(
  request: JjFinishOptions<A> & { workspaceName: string; branch: string },
): Effect.Effect<SandboxLifecycleResult<A>, SandboxError> =>
  Effect.gen(function* () {
    const { options, manager, result, workspaceName, branch } = request;
    const workspace = {
      path: request.path,
      name: workspaceName,
      baseRev: request.baseHead,
    };
    yield* mapJjError(manager.bookmark(options.hostRepoDir, workspace, branch));
    const changes = yield* mapJjError(
      manager.getChanges(`${workspaceName}@`, options.hostRepoDir, {
        workspaceName,
      }),
    );
    yield* mapJjError(manager.forgetWorkspace(options.hostRepoDir, workspace));
    return {
      result,
      branch,
      commits: [],
      changes,
      bookmark: branch,
      workspaceName,
      hasConflicts: changes.some((change) => change.conflict),
    };
  });

const finishIntegration = <A>(
  request: JjFinishOptions<A> & { workspaceName: string },
): Effect.Effect<SandboxLifecycleResult<A>, SandboxError> =>
  Effect.gen(function* () {
    const { options, manager, result, workspaceName } = request;
    const workspace: JjWorkspace = {
      path: request.path,
      name: workspaceName,
      baseRev: request.baseHead,
    };
    const integrated = yield* mapJjError(
      manager.integrate(options.hostRepoDir, workspace, {
        mode: options.jjStrategy,
      }),
    );
    yield* mapJjError(manager.forgetWorkspace(options.hostRepoDir, workspace));
    return {
      result,
      branch: "@",
      commits: [],
      changes: integrated.sourceChange
        ? [integrated.sourceChange, integrated.change]
        : [integrated.change],
      workspaceName,
      hasConflicts: integrated.hasConflicts,
    };
  });

const finishJj = <A>(
  request: JjFinishOptions<A>,
): Effect.Effect<SandboxLifecycleResult<A>, SandboxError> => {
  const strategy = request.options.branchStrategy ?? { type: "head" };
  if (strategy.type === "head" || request.workspaceName === undefined) {
    return finishHead(request);
  }
  const named = { ...request, workspaceName: request.workspaceName };
  return strategy.type === "branch"
    ? finishBookmark({ ...named, branch: strategy.branch })
    : finishIntegration(named);
};

export const withJjLifecycle = <A>(
  options: SandboxLifecycleOptions,
  sandbox: SandboxService,
  work: (ctx: SandboxContext) => Effect.Effect<A, SandboxError, Display>,
): Effect.Effect<SandboxLifecycleResult<A>, SandboxError, Display> =>
  Effect.gen(function* () {
    const manager = yield* JjWorkspaceManager;
    const path = options.hostWorktreePath ?? options.hostRepoDir;
    const strategy = options.branchStrategy ?? { type: "head" };
    const workspaceName =
      strategy.type === "head" ? undefined : path.split(/[\\/]/u).at(-1);
    yield* runOnSandboxReadyHooks({
      sandbox,
      sandboxRepoDir: options.sandboxRepoDir,
      hostWorktreePath: path,
      signal: options.signal ?? new AbortController().signal,
      sandboxHooks: options.hooks?.sandbox?.onSandboxReady ?? [],
      hostHooks: options.hooks?.host?.onSandboxReady ?? [],
    });
    const baseHead = (yield* mapJjError(manager.validate(path))).commitId;
    const result = yield* work({
      sandbox,
      sandboxRepoDir: options.sandboxRepoDir,
      baseHead,
    });
    yield* mapJjError(manager.snapshotWorkspace(path));
    if (options.captureRecordedDiff !== undefined) {
      yield* options.captureRecordedDiff({
        vcs: "jj",
        cwd: path,
        iterationBase: baseHead,
        jjCommandRunner: options.jjCommandRunner,
      });
    }
    return yield* finishJj({
      options,
      manager,
      workspaceName,
      path,
      baseHead,
      result,
    });
  }).pipe(
    Effect.provideService(
      JjWorkspaceManager,
      jjWorkspaceManagerService(options.jjCommandRunner),
    ),
  );
