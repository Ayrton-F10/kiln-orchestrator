import { FileSystem } from "@effect/platform";
import { Effect, Schema } from "effect";
import { dirname, join } from "node:path";
import { hasCode } from "./http.js";
import {
  decodeWorkGraphJson,
  emptyWorkGraph,
  parseWorkGraph,
  WorkGraphConflictError,
  WorkGraphIoError,
  WorkGraphLockedError,
  workGraphSchema,
} from "./work-graph.js";
import type { WorkGraph, WorkGraphError, WorkGraphNode } from "./work-graph.js";

const WORK_GRAPH_FILE = "work-graph.json";
const WORK_GRAPH_LOCK = "work-graph.lock";

/** The file a workspace's work graph is saved to. */
export const workGraphPath = (cwd: string): string =>
  join(cwd, ".sandcastle", WORK_GRAPH_FILE);

const lockPath = (cwd: string): string =>
  join(cwd, ".sandcastle", WORK_GRAPH_LOCK);

const ioError = (
  action: string,
  path: string,
  error: unknown,
): WorkGraphIoError =>
  new WorkGraphIoError({
    message: `Could not ${action} the work graph at ${path}: ${
      error instanceof Error ? error.message : String(error)
    }`,
  });

/** Read the workspace's work graph, or an empty graph when none is saved. */
export const readWorkGraph = (
  cwd: string,
): Effect.Effect<WorkGraph, WorkGraphError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = workGraphPath(cwd);
    const exists = yield* fs
      .exists(path)
      .pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      return emptyWorkGraph();
    }
    const text = yield* fs
      .readFileString(path)
      .pipe(Effect.mapError((error) => ioError("read", path, error)));
    return yield* decodeWorkGraphJson(text);
  });

const encodeWorkGraph = Schema.encodeUnknown(
  Schema.parseJson(workGraphSchema, { space: 2 }),
);

let temporaryCounter = 0;

const temporaryPath = (path: string): string => {
  temporaryCounter += 1;
  return `${path}.${String(process.pid)}.${String(temporaryCounter)}.tmp`;
};

const writeWorkGraph = (
  cwd: string,
  graph: WorkGraph,
): Effect.Effect<void, WorkGraphIoError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = workGraphPath(cwd);
    const temporary = temporaryPath(path);
    const text = yield* encodeWorkGraph(graph).pipe(
      Effect.mapError(
        (error) =>
          new WorkGraphIoError({
            message: `Could not encode the work graph: ${error.message}`,
          }),
      ),
    );
    yield* Effect.gen(function* () {
      yield* fs
        .makeDirectory(dirname(path), { recursive: true })
        .pipe(Effect.mapError((error) => ioError("create", path, error)));
      yield* fs
        .writeFileString(temporary, `${text}\n`)
        .pipe(Effect.mapError((error) => ioError("write", path, error)));
      yield* fs
        .rename(temporary, path)
        .pipe(Effect.mapError((error) => ioError("replace", path, error)));
    }).pipe(Effect.ensuring(fs.remove(temporary).pipe(Effect.ignore)));
  });

const acquireLock = (
  cwd: string,
): Effect.Effect<
  void,
  WorkGraphLockedError | WorkGraphIoError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = lockPath(cwd);
    yield* fs
      .makeDirectory(dirname(path), { recursive: true })
      .pipe(Effect.mapError((error) => ioError("create", path, error)));
    yield* fs.writeFileString(path, "", { flag: "wx" }).pipe(
      Effect.mapError((error) =>
        hasCode(error, "EEXIST")
          ? new WorkGraphLockedError({
              message:
                "Another Kiln process is updating the work graph. Try again.",
            })
          : ioError("lock", path, error),
      ),
    );
  });

const releaseLock = (
  cwd: string,
): Effect.Effect<void, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.remove(lockPath(cwd)).pipe(Effect.ignore);
  });

const pinnedIssueRefConflict = (
  current: WorkGraph,
  next: WorkGraph,
): WorkGraphConflictError | undefined => {
  const byId = new Map(current.nodes.map((node) => [node.id, node]));
  for (const node of next.nodes) {
    const existing = byId.get(node.id);
    if (
      existing?.issueRef !== undefined &&
      existing.issueRef !== node.issueRef
    ) {
      return new WorkGraphConflictError({
        message: `The work graph node ${node.id} is pinned to ${existing.issueRef}; an issue reference cannot change.`,
      });
    }
  }
  return undefined;
};

/**
 * Once an issue is published, the tracker owns its content. A replan projects
 * the same deterministic node ids again, so keep the pinned reference and the
 * published title/acceptance and update only the graph-owned structure.
 */
const preserveTrackerContent = (
  existing: WorkGraphNode,
  incoming: WorkGraphNode,
): WorkGraphNode => {
  if (existing.issueRef === undefined) {
    return incoming;
  }
  return {
    id: incoming.id,
    issueRef: existing.issueRef,
    contentSource: "tracker",
    title: existing.title,
    acceptance: existing.acceptance,
    dependsOn: incoming.dependsOn,
    ...(incoming.parentId === undefined ? {} : { parentId: incoming.parentId }),
    ...(existing.body === undefined ? {} : { body: existing.body }),
    ...(incoming.branch === undefined ? {} : { branch: incoming.branch }),
  };
};

const mergeNodes = (
  current: WorkGraph,
  incoming: readonly WorkGraphNode[],
): readonly WorkGraphNode[] => {
  const byId = new Map(current.nodes.map((node) => [node.id, node]));
  for (const node of incoming) {
    const existing = byId.get(node.id);
    byId.set(
      node.id,
      existing === undefined ? node : preserveTrackerContent(existing, node),
    );
  }
  return [...byId.values()];
};

/**
 * Mutate the graph under the lock, so a read-modify-write cannot interleave
 * with another writer. A crash leaves the previous graph intact.
 */
const commitWorkGraph = (
  cwd: string,
  build: (
    current: WorkGraph,
  ) => Effect.Effect<readonly WorkGraphNode[], WorkGraphError>,
): Effect.Effect<WorkGraph, WorkGraphError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    yield* acquireLock(cwd);
    return yield* Effect.gen(function* () {
      const current = yield* readWorkGraph(cwd);
      const nodes = yield* build(current);
      const graph = yield* parseWorkGraph({
        version: 1,
        revision: current.revision + 1,
        nodes,
      });
      const conflict = pinnedIssueRefConflict(current, graph);
      if (conflict !== undefined) {
        return yield* conflict;
      }
      yield* writeWorkGraph(cwd, graph);
      return graph;
    }).pipe(Effect.ensuring(releaseLock(cwd)));
  });

/** Replace every node when the caller is on the current revision. */
export const replaceWorkGraph = (
  cwd: string,
  nodes: readonly WorkGraphNode[],
  expectedRevision: number,
): Effect.Effect<WorkGraph, WorkGraphError, FileSystem.FileSystem> =>
  commitWorkGraph(cwd, (current) =>
    current.revision === expectedRevision
      ? Effect.succeed(nodes)
      : Effect.fail(
          new WorkGraphConflictError({
            message: `The work graph is at revision ${String(current.revision)}, not ${String(expectedRevision)}. Refresh and try again.`,
          }),
        ),
  );

/** Merge nodes by id, preserving everything the caller did not name. */
export const upsertWorkGraphNodes = (
  cwd: string,
  incoming: readonly WorkGraphNode[],
): Effect.Effect<WorkGraph, WorkGraphError, FileSystem.FileSystem> =>
  commitWorkGraph(cwd, (current) =>
    Effect.succeed(mergeNodes(current, incoming)),
  );
