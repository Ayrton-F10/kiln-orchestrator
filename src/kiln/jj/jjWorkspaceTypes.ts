import { Data } from "effect";
import type { Effect } from "effect";

/** A change reported by a repository operation. */
export interface VcsChange {
  /** Stable change identifier. */
  readonly changeId: string;
  /** Commit identifier for this change. */
  readonly commitId: string;
  /** First line of the change description. */
  readonly description: string;
  /** Whether the change has no file modifications. */
  readonly empty?: boolean;
  /** Whether the change records a conflict. */
  readonly conflict: boolean;
  /** Summary of the change's diff, when the VCS reports one. */
  readonly diffStat?: string;
  /** Name of the workspace the change belongs to, if any. */
  readonly workspaceName?: string;
  /** Bookmark or branch associated with the change, if any. */
  readonly bookmark?: string;
}

/** Failure from a host jj command or workspace operation. */
export class JjError extends Data.TaggedError("JjError")<{
  /** Human-readable command or workspace failure. */
  readonly message: string;
  /** jj arguments associated with the failure. */
  readonly args: readonly string[];
}> {}

/** Effect service that executes jj commands on the host. */
export interface JjCommandRunnerService {
  /** Run jj with arguments from a host working directory. */
  readonly run: (
    args: readonly string[],
    cwd: string,
  ) => Effect.Effect<string, JjError>;
}

/**
 * Metadata for one jj change reported by a run or dashboard query.
 */
export interface JjChangeInfo extends VcsChange {
  /** Whether the change has no file modifications. */
  readonly empty: boolean;
  /** Output of jj diff --stat for this change. */
  readonly diffStat: string;
}

/** Host path and revision used by an isolated jj workspace. */
export interface JjWorkspace {
  /** Working-copy directory on the host. */
  readonly path: string;
  /** Unique jj workspace name. */
  readonly name: string;
  /** Revision the workspace was created from. */
  readonly baseRev: string;
}

/** Workspace operations available through the injected jj service. */
export interface JjWorkspaceManagerService {
  /** Validate a jj repository and read its current revision. */
  readonly validate: (
    cwd: string,
  ) => Effect.Effect<
    { root: string; changeId: string; commitId: string },
    JjError
  >;
  /** Add a uniquely named jj workspace. */
  readonly createWorkspace: (
    cwd: string,
    options?: { name?: string; baseRev?: string },
  ) => Effect.Effect<JjWorkspace, JjError>;
  /** Snapshot file changes, recovering a stale working copy if needed. */
  readonly snapshotWorkspace: (path: string) => Effect.Effect<void, JjError>;
  /** Query structured metadata for a jj revset. */
  readonly getChanges: (
    revset: string,
    cwd: string,
    options?: { workspaceName?: string; includeDiffStat?: boolean },
  ) => Effect.Effect<JjChangeInfo[], JjError>;
  /** Return a unified diff or diff summary for a revision. */
  readonly getDiff: (
    rev: string,
    cwd: string,
    stat?: boolean,
  ) => Effect.Effect<string, JjError>;
  /** Integrate a workspace change onto a shared target. */
  readonly integrate: (
    cwd: string,
    workspace: JjWorkspace,
    options?: { mode?: "rebase" | "squash" | "merge"; target?: string },
  ) => Effect.Effect<
    {
      change: JjChangeInfo;
      sourceChange?: JjChangeInfo;
      hasConflicts: boolean;
    },
    JjError
  >;
  /** Preserve a workspace change under a named bookmark. */
  readonly bookmark: (
    cwd: string,
    workspace: JjWorkspace,
    name: string,
  ) => Effect.Effect<void, JjError>;
  /** Forget a workspace and remove its host directory. */
  readonly forgetWorkspace: (
    cwd: string,
    workspace: JjWorkspace,
  ) => Effect.Effect<void, JjError>;
}
