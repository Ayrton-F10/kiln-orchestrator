import { Effect } from "effect";
import type { Display } from "./Display.js";
import type {
  ExecError,
  HookTimeoutError,
  SandboxError,
  SyncError,
  SyncOutPathError,
} from "./errors.js";
import { runHostHook } from "./sandboxSetup.js";
import type { SandboxService } from "./SandboxFactory.js";
import type { Timeouts } from "./run.js";
import type {
  JjChangeInfo,
  JjCommandRunnerOption,
} from "./JjWorkspaceManager.js";
import type { BranchStrategy } from "./SandboxProvider.js";
import { withJjLifecycle } from "./JjSandboxLifecycle.js";
import { withGitLifecycle } from "./GitSandboxLifecycle.js";
import type { RunDiffSource } from "./runDiff.js";

export interface SandboxHooks {
  readonly host?: {
    readonly onWorktreeReady?: readonly {
      readonly command: string;
      readonly timeoutMs?: number;
    }[];
    readonly onSandboxReady?: readonly {
      readonly command: string;
      readonly timeoutMs?: number;
    }[];
  };
  readonly sandbox?: {
    readonly onSandboxReady?: readonly {
      readonly command: string;
      readonly sudo?: boolean;
      readonly timeoutMs?: number;
    }[];
  };
}

/**
 * Runs an array of host-side hook commands sequentially.
 * Each command runs on the host with the given cwd.
 * Fails fast on non-zero exit.
 */
export const runHostHooks = (
  hooks: readonly {
    readonly command: string;
    readonly timeoutMs?: number;
  }[],
  cwd: string,
  signal?: AbortSignal,
): Effect.Effect<void, ExecError | HookTimeoutError> =>
  Effect.gen(function* () {
    for (const hook of hooks) {
      yield* runHostHook(hook, cwd, signal);
    }
  });

export interface SandboxLifecycleOptions {
  readonly hostRepoDir: string;
  readonly sandboxRepoDir: string;
  readonly hooks?: SandboxHooks;
  readonly branch?: string;
  /** Host-side path to the worktree directory. Required when sandboxRepoDir
   *  is a sandbox path that doesn't exist on the host (e.g. /home/agent/workspace). */
  readonly hostWorktreePath?: string;
  /** Called after agent work completes but before host-side git operations (merge, commit collection).
   *  For isolated providers, this syncs changes from the sandbox to the host worktree.
   *  For bind-mount providers, this is a no-op (filesystem is already shared). */
  readonly applyToHost?: () => Effect.Effect<
    void,
    SyncError | SyncOutPathError
  >;
  /** AbortSignal passed through to lifecycle hooks so they can cooperatively cancel.
   *  When omitted, hooks receive a never-aborted signal. */
  readonly signal?: AbortSignal;
  /** Override default timeouts for built-in lifecycle steps. Unset keys keep their defaults. */
  readonly timeouts?: Timeouts;
  /** When true (used by `createWorktree`'s merge-to-head path), skip the post-merge
   *  detach-and-delete of the source branch so the worktree handle stays usable for
   *  subsequent `wt.run()` / `wt.interactive()` calls. */
  readonly keepSourceBranch?: boolean;
  readonly vcs?: "jj";
  readonly branchStrategy?: BranchStrategy;
  readonly jjStrategy?: "rebase" | "squash" | "merge";
  readonly jjCommandRunner?: JjCommandRunnerOption;
  readonly captureRecordedDiff?: (source: RunDiffSource) => Effect.Effect<void>;
}

export interface SandboxContext {
  readonly sandbox: SandboxService;
  readonly sandboxRepoDir: string;
  readonly baseHead: string;
}

export interface SandboxLifecycleResult<A> {
  readonly result: A;
  readonly branch: string;
  readonly commits: { sha: string }[];
  readonly changes?: JjChangeInfo[];
  readonly bookmark?: string;
  readonly workspaceName?: string;
  readonly hasConflicts?: boolean;
}

export const withSandboxLifecycle = <A>(
  options: SandboxLifecycleOptions,
  sandbox: SandboxService,
  work: (ctx: SandboxContext) => Effect.Effect<A, SandboxError, Display>,
): Effect.Effect<SandboxLifecycleResult<A>, SandboxError, Display> =>
  options.vcs === "jj"
    ? withJjLifecycle(options, sandbox, work)
    : withGitLifecycle(options, sandbox, work);
