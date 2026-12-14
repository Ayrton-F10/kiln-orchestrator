import { Effect, Exit, Layer } from "effect";
import type { Context } from "effect";
import { WorktreeError } from "../../errors.js";
import type { SandboxError } from "../../errors.js";
import {
  JjWorkspaceManager,
  jjWorkspaceManagerService,
} from "./JjWorkspaceManager.js";
import type { JjWorkspace } from "./JjWorkspaceManager.js";
import {
  metadataOverlays,
  removeMetadataOverlays,
} from "./jjMetadataMounts.js";
import {
  SandboxConfig,
  SandboxFactory,
  SANDBOX_REPO_DIR,
} from "../../SandboxFactory.js";
import type {
  SandboxInfo,
  SandboxService,
  WithSandboxResult,
  MountEntry,
} from "../../SandboxFactory.js";
import type { BindMountSandboxProvider } from "../../SandboxProvider.js";
import { startBindMountSandbox, startSandbox } from "../../startSandbox.js";
import { copyToWorktree } from "../../CopyToWorktree.js";
import { runHostHooks } from "../../SandboxLifecycle.js";

type Config = Context.Tag.Service<typeof SandboxConfig>;
type Work<A, E, R> = (
  info: SandboxInfo,
  sandbox: SandboxService,
) => Effect.Effect<A, E, R>;
type Hidden =
  | { readonly dir: string; readonly mounts: MountEntry[] }
  | undefined;

const acquireWorkspace = (
  config: Config,
): Effect.Effect<JjWorkspace, WorktreeError> => {
  if (config.branchStrategy.type === "head") {
    return Effect.succeed({
      path: config.hostRepoDir,
      name: "default",
      baseRev: "@",
    });
  }
  return Effect.gen(function* () {
    const manager = yield* JjWorkspaceManager;
    return yield* manager.createWorkspace(config.hostRepoDir, {
      name: config.name,
      baseRev:
        config.branchStrategy.type === "branch"
          ? config.branchStrategy.baseBranch
          : undefined,
    });
  }).pipe(
    Effect.provideService(
      JjWorkspaceManager,
      jjWorkspaceManagerService(config.jjCommandRunner),
    ),
    Effect.tap((workspace) =>
      Effect.sync(() => {
        try {
          config.onWorkspaceCreated?.(workspace.name);
        } catch {
          /* observers cannot fail the run */
        }
      }),
    ),
    Effect.mapError((error) => new WorktreeError({ message: error.message })),
  );
};

const prepareWorkspace = (
  config: Config,
  workspace: JjWorkspace,
): Effect.Effect<void, SandboxError> =>
  Effect.gen(function* () {
    if (
      config.branchStrategy.type !== "head" &&
      (config.copyToWorktree?.length ?? 0) > 0
    ) {
      yield* copyToWorktree(
        config.copyToWorktree ?? [],
        config.hostRepoDir,
        workspace.path,
        config.timeouts?.copyToWorktreeMs,
      );
    }
    const hooks = config.hooks?.host?.onWorktreeReady ?? [];
    if (hooks.length > 0) {
      yield* runHostHooks(hooks, workspace.path, config.signal);
    }
  });

const startMountedJj = (
  config: Config,
  workspace: JjWorkspace,
  request: { provider: BindMountSandboxProvider; hidden: Hidden },
): Effect.Effect<
  { info: SandboxInfo; sandbox: SandboxService; close: () => Promise<void> },
  SandboxError
> =>
  startBindMountSandbox({
    provider: request.provider,
    hostRepoDir: config.hostRepoDir,
    env: config.env,
    worktreeOrRepoPath: workspace.path,
    gitMounts: request.hidden?.mounts ?? [],
    protectGit: false,
    repoDir: SANDBOX_REPO_DIR,
  }).pipe(
    Effect.map(({ handle, sandbox, worktreePath }) => ({
      info: {
        hostWorktreePath: workspace.path,
        sandboxRepoPath: worktreePath,
        bindMountHandle: handle,
      },
      sandbox,
      close: () => handle.close(),
    })),
  );

const startJjSandbox = (
  config: Config,
  workspace: JjWorkspace,
  hidden: Hidden,
): Effect.Effect<
  { info: SandboxInfo; sandbox: SandboxService; close: () => Promise<void> },
  SandboxError
> => {
  const provider = config.sandboxProvider;
  if (provider.tag === "isolated") {
    return Effect.fail(
      new WorktreeError({
        message:
          "jj workspaces require a bind-mount or no-sandbox provider; isolated providers still use Git bundle transfer",
      }),
    );
  }
  if (provider.tag === "bind-mount") {
    return startMountedJj(config, workspace, { provider, hidden });
  }
  return startSandbox({
    provider,
    hostRepoDir: config.hostRepoDir,
    env: config.env,
    worktreeOrRepoPath: workspace.path,
  }).pipe(
    Effect.map(({ handle, sandbox, worktreePath }) => ({
      info: { hostWorktreePath: workspace.path, sandboxRepoPath: worktreePath },
      sandbox,
      close: () => handle.close(),
    })),
  );
};

const useWorkspace = <A, E, R>(
  config: Config,
  workspace: JjWorkspace,
  makeEffect: Work<A, E, R>,
): Effect.Effect<WithSandboxResult<A>, E | SandboxError, R> =>
  Effect.gen(function* () {
    yield* prepareWorkspace(config, workspace);
    return yield* Effect.acquireUseRelease(
      config.sandboxProvider.tag === "bind-mount"
        ? metadataOverlays(workspace.path)
        : Effect.as(Effect.void, undefined),
      (hidden) =>
        Effect.acquireUseRelease(
          startJjSandbox(config, workspace, hidden),
          ({ info, sandbox }) =>
            makeEffect(info, sandbox).pipe(
              Effect.map((value) => ({
                value,
                preservedWorktreePath: undefined,
              })),
            ),
          ({ close }) => Effect.promise(close),
        ),
      (hidden) =>
        hidden === undefined ? Effect.void : removeMetadataOverlays(hidden.dir),
    );
  });

const preserveOnFailure = (
  config: Config,
  workspace: JjWorkspace,
  exit: Exit.Exit<unknown, unknown>,
): Effect.Effect<void> =>
  config.branchStrategy.type !== "head" && Exit.isFailure(exit)
    ? Effect.sync(() => {
        process.stderr.write(`jj workspace preserved at ${workspace.path}\n`);
      })
    : Effect.void;

const withJjSandbox = <A, E, R>(
  config: Config,
  makeEffect: Work<A, E, R>,
): Effect.Effect<WithSandboxResult<A>, E | SandboxError, R> =>
  Effect.acquireUseRelease(
    acquireWorkspace(config),
    (workspace) => useWorkspace(config, workspace, makeEffect),
    (workspace, exit) => preserveOnFailure(config, workspace, exit),
  );

export const JjSandboxFactory = {
  layer: Layer.effect(
    SandboxFactory,
    SandboxConfig.pipe(
      Effect.map((config) => ({
        withSandbox: <A, E, R>(makeEffect: Work<A, E, R>) =>
          withJjSandbox(config, makeEffect),
      })),
    ),
  ),
};
