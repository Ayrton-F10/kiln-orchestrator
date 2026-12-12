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
