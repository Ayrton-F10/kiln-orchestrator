import { Effect } from "effect";
import {
  jjCommandRunnerService,
  jjWorkspaceManagerService,
} from "../JjWorkspaceManager.js";
import type {
  JjChangeInfo,
  JjCommandRunnerOption,
  JjWorkspace,
} from "../JjWorkspaceManager.js";

export type {
  JjChangeInfo,
  JjCommandRunnerOption,
  JjWorkspace,
} from "../JjWorkspaceManager.js";

const runEffect = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
  Effect.runPromise(effect);

export interface JjChangeQueryOptions {
  readonly workspaceName?: string;
  readonly includeDiffStat?: boolean;
}

export interface JjValidation {
  readonly root: string;
  readonly changeId: string;
  readonly commitId: string;
}

export interface JjWorkspaceApi {
  readonly run: (args: readonly string[], cwd: string) => Promise<string>;
  readonly validate: (cwd: string) => Promise<JjValidation>;
  readonly createWorkspace: (
    cwd: string,
    options?: { readonly name?: string; readonly baseRev?: string },
  ) => Promise<JjWorkspace>;
  readonly snapshotWorkspace: (path: string) => Promise<void>;
  readonly getChanges: (
    revset: string,
    cwd: string,
    options?: JjChangeQueryOptions,
  ) => Promise<JjChangeInfo[]>;
  readonly getDiff: (
    rev: string,
    cwd: string,
    stat?: boolean,
  ) => Promise<string>;
}

/** Promise API for the host Jujutsu operations Sandcastle performs. */
export const createJjWorkspaceApi = (
  runner?: JjCommandRunnerOption,
): JjWorkspaceApi => {
  const commands = jjCommandRunnerService(runner);
  const workspaces = jjWorkspaceManagerService(runner);
  return {
    run: (args, cwd) => runEffect(commands.run(args, cwd)),
    validate: (cwd) => runEffect(workspaces.validate(cwd)),
    createWorkspace: (cwd, options) =>
      runEffect(workspaces.createWorkspace(cwd, options)),
    snapshotWorkspace: (path) => runEffect(workspaces.snapshotWorkspace(path)),
    getChanges: (revset, cwd, options) =>
      runEffect(workspaces.getChanges(revset, cwd, options)),
    getDiff: (rev, cwd, stat) => runEffect(workspaces.getDiff(rev, cwd, stat)),
  };
};
