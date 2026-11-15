import { Data } from "effect";
import type { Effect } from "effect";

export class JjError extends Data.TaggedError("JjError")<{
  readonly message: string;
  readonly args: readonly string[];
}> {}

export interface JjCommandRunnerService {
  readonly run: (
    args: readonly string[],
    cwd: string,
  ) => Effect.Effect<string, JjError>;
}

export interface JjChangeInfo {
  readonly changeId: string;
  readonly commitId: string;
  readonly description: string;
  readonly empty: boolean;
  readonly conflict: boolean;
  readonly diffStat: string;
  readonly workspaceName?: string;
  readonly bookmark?: string;
}

export interface JjWorkspace {
  readonly path: string;
  readonly name: string;
  readonly baseRev: string;
}

export interface JjWorkspaceManagerService {
  readonly validate: (
    cwd: string,
  ) => Effect.Effect<
    { root: string; changeId: string; commitId: string },
    JjError
  >;
  readonly createWorkspace: (
    cwd: string,
    options?: { name?: string; baseRev?: string },
  ) => Effect.Effect<JjWorkspace, JjError>;
  readonly snapshotWorkspace: (path: string) => Effect.Effect<void, JjError>;
  readonly getChanges: (
    revset: string,
    cwd: string,
    options?: { workspaceName?: string; includeDiffStat?: boolean },
  ) => Effect.Effect<JjChangeInfo[], JjError>;
  readonly getDiff: (
    rev: string,
    cwd: string,
    stat?: boolean,
  ) => Effect.Effect<string, JjError>;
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
  readonly bookmark: (
    cwd: string,
    workspace: JjWorkspace,
    name: string,
  ) => Effect.Effect<void, JjError>;
  readonly forgetWorkspace: (
    cwd: string,
    workspace: JjWorkspace,
  ) => Effect.Effect<void, JjError>;
}
