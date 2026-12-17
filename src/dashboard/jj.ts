/* oxlint-disable eslint/max-lines-per-function */
import { Effect } from "effect";
import { join } from "node:path";

import type { DashboardRegistry } from "./registry-types.js";
import { now } from "./run-factory.js";
import type { DashboardRun } from "./types.js";
import { hostGit } from "../kiln/adapters/hostGit.js";

import { JjError, jjWorkspaceManagerService } from "../kiln/jj/service.js";
import type {
  JjChangeInfo,
  JjCommandRunnerOption,
} from "../kiln/jj/service.js";

const parseGitLog = (output: string): JjChangeInfo[] =>
  output
    .trimEnd()
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [sha = "", ...rest] = line.split("\t");
      const description = rest.join("\t");
      return {
        changeId: sha,
        commitId: sha,
        description,
        empty: false,
        conflict: false,
        diffStat: "",
      };
    });

export interface DashboardJj {
  readonly update: (entry: DashboardRun) => Effect.Effect<void>;
  readonly graph: Effect.Effect<JjChangeInfo[]>;
  readonly diff: (rev: string) => Effect.Effect<string, JjError>;
}

export const createDashboardJj = (
  registry: DashboardRegistry,
  runner?: JjCommandRunnerOption,
  vcs: "git" | "jj" = "jj",
): DashboardJj => {
  if (vcs === "jj") {
    const service = jjWorkspaceManagerService(runner);
    const refreshGraph = service
      .getChanges(
        "ancestors(@, 20) | working_copies() | bookmarks()",
        registry.cwd,
        {
          includeDiffStat: false,
        },
      )
      .pipe(
        Effect.tap((changes) =>
          Effect.sync(() => {
            registry.graph.length = 0;
            registry.graph.push(...changes);
          }),
        ),
        Effect.orElseSucceed(() => {
          registry.graph.length = 0;
          return [];
        }),
      );
    const update = (entry: DashboardRun): Effect.Effect<void> =>
      Effect.gen(function* () {
        const rev =
          entry.workspaceName === undefined ? "@" : `${entry.workspaceName}@`;
        if (entry.workspaceName !== undefined) {
          yield* service.snapshotWorkspace(
            join(
              registry.cwd,
              ".sandcastle",
              "workspaces",
              entry.workspaceName,
            ),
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
        yield* refreshGraph;
      }).pipe(Effect.ignore);
    const graph = refreshGraph;
    const diff = (rev: string): Effect.Effect<string, JjError> =>
      service.getDiff(rev, registry.cwd);
    return { update, graph, diff };
  }

  const runGit = (args: readonly string[]): Effect.Effect<string, JjError> =>
    hostGit(args, registry.cwd).pipe(
      Effect.mapError((error) => new JjError({ message: error.message, args })),
    );

  const refreshGraph = runGit(["log", "-20", "--format=%H%x09%s"]).pipe(
    Effect.map((output) => {
      const changes = parseGitLog(output);
      registry.graph.length = 0;
      registry.graph.push(...changes);
      return changes;
    }),
    Effect.orElseSucceed(() => {
      registry.graph.length = 0;
      return [];
    }),
  );

  const update = (entry: DashboardRun): Effect.Effect<void> =>
    Effect.gen(function* () {
      const output = yield* runGit(["log", "-20", "--format=%H%x09%s"]);
      entry.latestChanges = parseGitLog(output);
      yield* refreshGraph;
    }).pipe(Effect.ignore);

  const graph = refreshGraph;

  const diff = (rev: string): Effect.Effect<string, JjError> => {
    if (rev.length === 0 || rev === "@") {
      return Effect.gen(function* () {
        const tracked = yield* runGit(["diff", "HEAD"]).pipe(
          Effect.orElseSucceed(() => ""),
        );
        const status = yield* runGit(["status", "--short"]).pipe(
          Effect.orElseSucceed(() => ""),
        );
        return `${tracked}\n${status}`.trim();
      });
    }
    return runGit(["show", rev]);
  };

  return { update, graph, diff };
};
