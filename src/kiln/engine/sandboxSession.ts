import { Effect } from "effect";
import { startSandbox } from "../../startSandbox.js";
import type {
  StartSandboxError,
  StartSandboxResult,
} from "../../startSandbox.js";

import type { ExecResult, MountEntry } from "../../SandboxFactory.js";
import type { SandboxProvider } from "../../SandboxProvider.js";

/** One command inside a sandbox session. */
export interface SandboxSessionExecOptions {
  readonly cwd?: string;
  readonly sudo?: boolean;
  readonly stdin?: string;
  readonly onLine?: (line: string) => void;
}

export type SandboxSessionExecResult = ExecResult;

/** A started sandbox, exposed as promises for host-side tools. */
export interface SandboxSession {
  readonly sandboxHomedir: string | undefined;
  readonly exec: (
    command: string,
    options?: SandboxSessionExecOptions,
  ) => Promise<SandboxSessionExecResult>;
  readonly copyIn: (hostPath: string, sandboxPath: string) => Promise<void>;
  readonly close: () => Promise<void>;
}

export interface StartSandboxSessionOptions {
  readonly provider: SandboxProvider;
  readonly hostRepoDir: string;
  readonly env: Record<string, string>;
  readonly worktreeOrRepoPath: string;
  readonly gitMounts?: readonly MountEntry[];
  readonly protectGit?: boolean;
  readonly repoDir?: string;
  readonly copyPaths?: readonly string[];
  readonly copySourceDir?: string;
}

const runEffect = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
  Effect.runPromise(effect);

const sessionFrom = (started: StartSandboxResult): SandboxSession => {
  const { handle, sandbox } = started;
  const sandboxHomedir =
    "sandboxHomedir" in handle
      ? (handle as { readonly sandboxHomedir?: string }).sandboxHomedir
      : undefined;
  return {
    sandboxHomedir,
    exec: (command, options) =>
      runEffect(
        sandbox.exec(command, {
          ...(options?.cwd === undefined ? {} : { cwd: options.cwd }),
          ...(options?.sudo === undefined ? {} : { sudo: options.sudo }),
          ...(options?.stdin === undefined ? {} : { stdin: options.stdin }),
          ...(options?.onLine === undefined ? {} : { onLine: options.onLine }),
        }),
      ),
    copyIn: (hostPath, sandboxPath) =>
      runEffect(sandbox.copyIn(hostPath, sandboxPath)),
    close: async () => {
      await handle.close();
    },
  };
};

const startEffect = (
  options: StartSandboxSessionOptions,
): Effect.Effect<StartSandboxResult, StartSandboxError> => {
  const { provider } = options;
  const shared = {
    hostRepoDir: options.hostRepoDir,
    env: options.env,
  };
  if (provider.tag === "none") {
    return startSandbox({
      provider,
      ...shared,
      worktreeOrRepoPath: options.worktreeOrRepoPath,
    });
  }
  if (provider.tag === "isolated") {
    if (
      options.copyPaths !== undefined &&
      options.copySourceDir !== undefined
    ) {
      return startSandbox({
        provider,
        ...shared,
        worktreeOrRepoPath: undefined,
        copyPaths: [...options.copyPaths],
        copySourceDir: options.copySourceDir,
      });
    }
    return startSandbox({
      provider,
      ...shared,
      worktreeOrRepoPath: undefined,
    });
  }
  return startSandbox({
    provider,
    ...shared,
    worktreeOrRepoPath: options.worktreeOrRepoPath,
    gitMounts: [...(options.gitMounts ?? [])],
    ...(options.protectGit === undefined
      ? {}
      : { protectGit: options.protectGit }),
    repoDir: options.repoDir ?? options.hostRepoDir,
  });
};

/**
 * Start a sandbox for a host tool such as the doctor. The session owns the
 * handle: call `close()` when done.
 */
export const startSandboxSession = (
  options: StartSandboxSessionOptions,
): Promise<SandboxSession> =>
  Effect.runPromise(
    startEffect(options).pipe(Effect.map((started) => sessionFrom(started))),
  );
