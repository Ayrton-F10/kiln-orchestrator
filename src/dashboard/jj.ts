import { Effect } from "effect";
import { join } from "node:path";
import { jjWorkspaceManagerService } from "../JjWorkspaceManager.js";
import type {
  JjChangeInfo,
  JjCommandRunnerOption,
  JjError,
} from "../JjWorkspaceManager.js";
import type { DashboardRegistry } from "./registry.js";
import { now } from "./registry.js";
import type { DashboardRun } from "./types.js";

export interface DashboardJj {
  readonly update: (entry: DashboardRun) => Effect.Effect<void>;
  readonly graph: Effect.Effect<JjChangeInfo[]>;
  readonly diff: (rev: string) => Effect.Effect<string, JjError>;
}

export const createDashboardJj = (
  registry: DashboardRegistry,
  runner?: JjCommandRunnerOption,
): DashboardJj => {
  const service = jjWorkspaceManagerService(runner);
  const update = (entry: DashboardRun): Effect.Effect<void> =>
    Effect.gen(function* () {
      const rev =
        entry.workspaceName === undefined ? "@" : `${entry.workspaceName}@`;
      if (entry.workspaceName !== undefined) {
        yield* service.snapshotWorkspace(
          join(registry.cwd, ".sandcastle", "workspaces", entry.workspaceName),
        );
      }
      const changes = yield* service.getChanges(rev, registry.cwd, {
        workspaceName: entry.workspaceName,
      });
      entry.latestChanges = changes;
      registry.publish({
        type: "jj_updated",
        runId: entry.runId,
        workspaceName: entry.workspaceName,
        changes,
        timestamp: now(),
      });
    }).pipe(Effect.ignore);
  const graph = service
    .getChanges(
      "ancestors(@, 20) | working_copies() | bookmarks()",
      registry.cwd,
      {
        includeDiffStat: false,
      },
    )
    .pipe(Effect.orElseSucceed(() => []));
  const diff = (rev: string): Effect.Effect<string, JjError> =>
    service.getDiff(rev, registry.cwd);
  return { update, graph, diff };
};
