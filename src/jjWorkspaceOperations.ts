import { Effect } from "effect";
import {
  createWorkspace,
  forgetWorkspace,
  getChanges,
  snapshotWorkspace,
  validateRepo,
} from "./jjWorkspaceCore.js";
import { integrate } from "./jjIntegration.js";
import type {
  JjCommandRunnerService,
  JjWorkspaceManagerService,
} from "./jjWorkspaceTypes.js";

export const makeJjWorkspaceManager = (
  run: JjCommandRunnerService["run"],
): JjWorkspaceManagerService => ({
  validate: (cwd) => validateRepo(run, cwd),
  createWorkspace: (cwd, options) => createWorkspace(run, cwd, options),
  snapshotWorkspace: (path) => snapshotWorkspace(run, path),
  getChanges: (revset, cwd, options) =>
    getChanges(run, { revset, cwd, ...options }),
  getDiff: (rev, cwd, stat = false) =>
    run(["diff", "-r", rev, stat ? "--stat" : "--git"], cwd),
  integrate: (cwd, workspace, options) =>
    integrate(run, { cwd, workspace, options }),
  bookmark: (cwd, workspace, name) =>
    snapshotWorkspace(run, workspace.path).pipe(
      Effect.andThen(
        run(["bookmark", "set", name, "-r", `${workspace.name}@`], cwd),
      ),
      Effect.asVoid,
    ),
  forgetWorkspace: (cwd, workspace) => forgetWorkspace(run, cwd, workspace),
});
