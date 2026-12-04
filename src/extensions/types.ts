import type { RunObserver } from "./RunObserver.js";
import type { SandboxProvisioner } from "./SandboxProvisioner.js";

/**
 * One change reported by a run's version control.
 *
 * The core uses this shape; the Kiln jj module narrows it to the fields jj
 * always reports (`JjChangeInfo extends VcsChange`).
 */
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

/** A workspace a run can execute in. */
export interface WorkspaceInfo {
  /** Unique workspace name. */
  readonly name: string;
  /** Host path to the workspace directory, when known. */
  readonly path?: string;
  /** Revision the workspace was created from, when known. */
  readonly baseRev?: string;
}

/** The version-control result of running in a workspace. */
export interface WorkspaceRunResult {
  /** Branch or revision the run finished on. */
  readonly branch: string;
  /** Commits produced by the run. */
  readonly commits: readonly { readonly sha: string }[];
  /** Changes produced by the run, when the VCS reports them. */
  readonly changes?: readonly VcsChange[];
  /** Bookmark created for the run, if any. */
  readonly bookmark?: string;
  /** Name of the workspace used for the run, if any. */
  readonly workspaceName?: string;
  /** Whether a change produced by the run contains a conflict. */
  readonly hasConflicts?: boolean;
}

/** Extension points a run can attach to. */
export interface SandcastleExtensions {
  /** Observers notified of a run's lifecycle and diff events. */
  readonly observers?: readonly RunObserver[];
  /** Provisioners that prepare a sandbox before the agent runs in it. */
  readonly provisioners?: readonly SandboxProvisioner[];
}
