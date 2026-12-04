import type { Effect } from "effect";
import type { SyncError, SyncOutPathError } from "./errors.js";
import type { JjCommandRunnerOption } from "./JjWorkspaceManager.js";
import type { BranchStrategy } from "./SandboxProvider.js";
import type { SandboxService } from "./SandboxFactory.js";
import type { Timeouts } from "./run.js";
import type { RunDiffSource } from "./extensions/RunObserver.js";
import type { VcsChange } from "./extensions/types.js";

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
  readonly changes?: VcsChange[];
  readonly bookmark?: string;
  readonly workspaceName?: string;
  readonly hasConflicts?: boolean;
}
