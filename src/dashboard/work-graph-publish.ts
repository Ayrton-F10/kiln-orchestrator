import type { FileSystem } from "@effect/platform";
import { Effect, Either } from "effect";
import type {
  CreatedIssue,
  IssueDraft,
  IssueTracker,
} from "./issue-tracker.js";
import { createIssueTracker } from "./issue-tracker.js";
import type { WorkGraph, WorkGraphError, WorkGraphNode } from "./work-graph.js";
import {
  WorkGraphConflictError,
  WorkGraphInvalidError,
  WorkGraphLockedError,
} from "./work-graph.js";
import {
  childCountsOf,
  descendantsOf,
  draftBody,
  publishedNode,
  refsById,
} from "./work-graph-publish-plan.js";
import { readWorkGraph, upsertWorkGraphNodes } from "./work-graph-store.js";

/** What the dashboard asks the server to publish. */
export interface PublishWorkGraphRequest {
  readonly expectedRevision: number;
  /** The tracker-owned issue whose local descendants are published. */
  readonly rootId: string;
}

export type PublishNodeStatus =
  | "published"
  | "already-linked"
  | "skipped"
  | "failed";

/** What happened to one node during a publish. */
export interface PublishNodeResult {
  readonly id: string;
  readonly title: string;
  readonly status: PublishNodeStatus;
  /** The tracker reference, once the node has one. */
  readonly issueRef?: string;
  /** A link to the tracker issue, when the adapter knows one. */
  readonly url?: string;
  /** Why a publish failed, when it did. */
  readonly error?: string;
}

export interface PublishWorkGraphResult {
  readonly graph: WorkGraph;
  readonly results: readonly PublishNodeResult[];
}

/** One publish at a time per workspace; `gh` calls are slow and stay unlocked. */
const activePublishes = new Set<string>();

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const trackerFor = (
  cwd: string,
  tracker: IssueTracker | undefined,
): Effect.Effect<IssueTracker, WorkGraphInvalidError> =>
  tracker === undefined
    ? Effect.tryPromise({
        try: () => createIssueTracker(cwd),
        catch: (error) =>
          new WorkGraphInvalidError({
            message: `Could not select the project's issue tracker: ${messageOf(error)}`,
          }),
      })
    : Effect.succeed(tracker);

const revisionConflict = (
  graph: WorkGraph,
  expectedRevision: number,
): WorkGraphConflictError | undefined =>
  graph.revision === expectedRevision
    ? undefined
    : new WorkGraphConflictError({
        message: `The work graph is at revision ${String(graph.revision)}, not ${String(expectedRevision)}. Refresh and try again.`,
      });

const rootOf = (
  graph: WorkGraph,
  rootId: string,
): Effect.Effect<WorkGraphNode, WorkGraphInvalidError> => {
  const root = graph.nodes.find((node) => node.id === rootId);
  if (root === undefined) {
    return Effect.fail(
      new WorkGraphInvalidError({
        message: `The work graph has no node ${rootId}.`,
      }),
    );
  }
  if (root.contentSource !== "tracker" || root.issueRef === undefined) {
    return Effect.fail(
      new WorkGraphInvalidError({
        message:
          "Publishing needs an issue from the tracker. Start the orchestration from an issue first.",
      }),
    );
  }
  return Effect.succeed(root);
};

const alreadyLinked = (node: WorkGraphNode): PublishNodeResult | undefined =>
  node.issueRef === undefined
    ? undefined
    : {
        id: node.id,
        title: node.title,
        status: "already-linked",
        issueRef: node.issueRef,
      };

const allLinkedResults = (
  descendants: readonly WorkGraphNode[],
): readonly PublishNodeResult[] =>
  descendants.map((node) => ({
    id: node.id,
    title: node.title,
    status: "already-linked",
    ...(node.issueRef === undefined ? {} : { issueRef: node.issueRef }),
  }));

const skipped = (
  node: WorkGraphNode,
  blocked: ReadonlySet<string>,
): PublishNodeResult | undefined =>
  node.issueRef === undefined &&
  node.parentId !== undefined &&
  blocked.has(node.parentId)
    ? { id: node.id, title: node.title, status: "skipped" }
    : undefined;

interface PublishRun {
  readonly cwd: string;
  readonly createIssue: (draft: IssueDraft) => Promise<CreatedIssue>;
  readonly childCounts: ReadonlyMap<string, number>;
  readonly refById: Map<string, string>;
  readonly results: PublishNodeResult[];
  readonly blocked: Set<string>;
  readonly graph: WorkGraph;
}

const createNode = (
  run: PublishRun,
  node: WorkGraphNode,
  parentRef: string | undefined,
): Effect.Effect<WorkGraph, WorkGraphError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const created = yield* Effect.tryPromise({
      try: () =>
        run.createIssue({
          title: node.title,
          body: draftBody(node, run.childCounts.get(node.id) ?? 0),
          ...(parentRef === undefined ? {} : { parentRef }),
        }),
      catch: (error) => messageOf(error),
    }).pipe(Effect.either);
    if (Either.isLeft(created)) {
      run.blocked.add(node.id);
      run.results.push({
        id: node.id,
        title: node.title,
        status: "failed",
        error: created.left,
      });
      return run.graph;
    }
    const { ref: issueRef, issue } = created.right;
    run.refById.set(node.id, issueRef);
    run.results.push({
      id: node.id,
      title: node.title,
      status: "published",
      issueRef,
      url: issue.url,
    });
    return yield* upsertWorkGraphNodes(run.cwd, [
      publishedNode(node, issueRef),
    ]);
  });

const publishDescendants = (
  run: PublishRun,
  descendants: readonly WorkGraphNode[],
): Effect.Effect<WorkGraph, WorkGraphError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    let { graph } = run;
    for (const node of descendants) {
      const linked = alreadyLinked(node);
      if (linked !== undefined) {
        run.results.push(linked);
        continue;
      }
      const skip = skipped(node, run.blocked);
      if (skip !== undefined) {
        run.blocked.add(node.id);
        run.results.push(skip);
        continue;
      }
      const parentRef =
        node.parentId === undefined
          ? undefined
          : run.refById.get(node.parentId);
      if (node.parentId !== undefined && parentRef === undefined) {
        run.blocked.add(node.id);
        run.results.push({
          id: node.id,
          title: node.title,
          status: "failed",
          error: "The parent issue was not published.",
        });
        continue;
      }
      graph = yield* createNode(run, node, parentRef);
    }
    return graph;
  });

const runPublish = (
  cwd: string,
  request: PublishWorkGraphRequest,
  tracker: IssueTracker | undefined,
): Effect.Effect<
  PublishWorkGraphResult,
  WorkGraphError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const graph = yield* readWorkGraph(cwd);
    const conflict = revisionConflict(graph, request.expectedRevision);
    if (conflict !== undefined) {
      return yield* conflict;
    }
    const root = yield* rootOf(graph, request.rootId);
    const descendants = descendantsOf(graph.nodes, root.id);
    if (descendants.length === 0) {
      return { graph, results: [] };
    }
    if (descendants.every((node) => node.issueRef !== undefined)) {
      return { graph, results: allLinkedResults(descendants) };
    }
    const adapter = yield* trackerFor(cwd, tracker);
    const { createIssue } = adapter;
    if (createIssue === undefined) {
      return yield* new WorkGraphInvalidError({
        message:
          "The project's issue tracker cannot publish issues yet. Configure a tracker with a publish adapter.",
      });
    }
    const run: PublishRun = {
      cwd,
      createIssue,
      childCounts: childCountsOf(graph.nodes),
      refById: refsById(graph.nodes),
      results: [],
      blocked: new Set(),
      graph,
    };
    const current = yield* publishDescendants(run, descendants);
    return { graph: current, results: run.results };
  });

/**
 * Publish every draft below a tracker-owned root. One-way: the tracker keeps
 * the new issues, the graph pins their references, and nothing is read back.
 * A tracker can be injected, which is where Linear plugs in.
 */
export const publishWorkGraph = (
  cwd: string,
  request: PublishWorkGraphRequest,
  tracker?: IssueTracker,
): Effect.Effect<
  PublishWorkGraphResult,
  WorkGraphError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    if (activePublishes.has(cwd)) {
      return yield* new WorkGraphLockedError({
        message:
          "A publish is already running for this workspace. Wait for it to finish.",
      });
    }
    activePublishes.add(cwd);
    return yield* runPublish(cwd, request, tracker).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          activePublishes.delete(cwd);
        }),
      ),
    );
  });
