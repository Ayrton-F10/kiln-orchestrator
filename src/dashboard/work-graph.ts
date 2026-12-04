import { Data, Effect, Schema } from "effect";

/** The on-disk work-graph format version. */
export const WORK_GRAPH_VERSION = 1;

/** One issue or sub-issue in the work graph. */
export interface WorkGraphNode {
  /** Stable identity used by edges; never reused. */
  readonly id: string;
  /** The tracker issue this node maps to, once imported or published. */
  readonly issueRef?: string;
  /** The grouping parent, or absent for a root issue. */
  readonly parentId?: string;
  /** Whether the tracker or the local graph owns this node's content. */
  readonly contentSource: "tracker" | "local";
  /** Short display title. */
  readonly title: string;
  /** Local brief; absent when the tracker owns the content. */
  readonly body?: string;
  /** Observable criteria for the author. */
  readonly acceptance: readonly string[];
  /** Node ids that must finish before this one starts. */
  readonly dependsOn: readonly string[];
  /** Branch or bookmark the implementation builds on. */
  readonly branch?: string;
}

/** The durable decomposition of issues into sub-issues and their dependencies. */
export interface WorkGraph {
  readonly version: typeof WORK_GRAPH_VERSION;
  /** Monotonic counter: every accepted write increments it. */
  readonly revision: number;
  readonly nodes: readonly WorkGraphNode[];
}

const revisionSchema = Schema.NonNegative.pipe(Schema.int());

export const workGraphNodeSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  issueRef: Schema.optional(Schema.NonEmptyString),
  parentId: Schema.optional(Schema.NonEmptyString),
  contentSource: Schema.Literal("tracker", "local"),
  title: Schema.NonEmptyString,
  body: Schema.optional(Schema.String),
  acceptance: Schema.optionalWith(Schema.Array(Schema.NonEmptyString), {
    default: () => [],
  }),
  dependsOn: Schema.optionalWith(Schema.Array(Schema.NonEmptyString), {
    default: () => [],
  }),
  branch: Schema.optional(Schema.NonEmptyString),
});

export const workGraphSchema = Schema.Struct({
  version: Schema.Literal(WORK_GRAPH_VERSION),
  revision: revisionSchema,
  nodes: Schema.Array(workGraphNodeSchema),
});

export const replaceWorkGraphRequestSchema = Schema.Struct({
  expectedRevision: revisionSchema,
  nodes: Schema.Array(workGraphNodeSchema),
});

export const publishWorkGraphRequestSchema = Schema.Struct({
  expectedRevision: revisionSchema,
  rootId: Schema.NonEmptyString,
});

/** A work graph that has not been written yet. */
export const emptyWorkGraph = (): WorkGraph => ({
  version: WORK_GRAPH_VERSION,
  revision: 0,
  nodes: [],
});

/** The saved graph is not a valid work graph. */
export class WorkGraphInvalidError extends Data.TaggedError(
  "WorkGraphInvalidError",
)<{
  readonly message: string;
}> {}

/** The caller wrote against a revision that is no longer current. */
export class WorkGraphConflictError extends Data.TaggedError(
  "WorkGraphConflictError",
)<{
  readonly message: string;
}> {}

/** Another process holds the graph's write lock. */
export class WorkGraphLockedError extends Data.TaggedError(
  "WorkGraphLockedError",
)<{
  readonly message: string;
}> {}

/** The graph could not be read or written. */
export class WorkGraphIoError extends Data.TaggedError("WorkGraphIoError")<{
  readonly message: string;
}> {}

export type WorkGraphError =
  | WorkGraphInvalidError
  | WorkGraphConflictError
  | WorkGraphLockedError
  | WorkGraphIoError;

const invalidFrom = (error: unknown): WorkGraphInvalidError =>
  error instanceof WorkGraphInvalidError
    ? error
    : new WorkGraphInvalidError({
        message: `Invalid work graph: ${
          error instanceof Error ? error.message : String(error)
        }`,
      });

const assertUnique = (values: readonly string[], label: string): void => {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) {
      throw new WorkGraphInvalidError({
        message: `The work graph has a duplicate ${label}: ${value}.`,
      });
    }
    seen.add(value);
  }
};

const assertContentSource = (nodes: readonly WorkGraphNode[]): void => {
  for (const node of nodes) {
    const trackerWithoutRef =
      node.issueRef === undefined && node.contentSource === "tracker";
    const refWithoutTracker =
      node.issueRef !== undefined && node.contentSource === "local";
    if (trackerWithoutRef || refWithoutTracker) {
      throw new WorkGraphInvalidError({
        message: `The work graph node ${node.id} has an inconsistent content source.`,
      });
    }
  }
};

const assertKnownEdges = (nodes: readonly WorkGraphNode[]): void => {
  const ids = new Set(nodes.map((node) => node.id));
  for (const node of nodes) {
    if (node.parentId === node.id) {
      throw new WorkGraphInvalidError({
        message: `The work graph node ${node.id} is its own parent.`,
      });
    }
    if (node.parentId !== undefined && !ids.has(node.parentId)) {
      throw new WorkGraphInvalidError({
        message: `The work graph node ${node.id} has an unknown parent ${node.parentId}.`,
      });
    }
    for (const dependency of node.dependsOn) {
      if (dependency === node.id) {
        throw new WorkGraphInvalidError({
          message: `The work graph node ${node.id} depends on itself.`,
        });
      }
      if (!ids.has(dependency)) {
        throw new WorkGraphInvalidError({
          message: `The work graph node ${node.id} has an unknown dependency ${dependency}.`,
        });
      }
    }
  }
};

const assertAcyclic = (
  nodes: readonly WorkGraphNode[],
  edgesOf: (node: WorkGraphNode) => readonly string[],
  label: string,
): void => {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): void => {
    if (visiting.has(id)) {
      throw new WorkGraphInvalidError({
        message: `The work graph has a ${label} cycle at ${id}.`,
      });
    }
    if (visited.has(id)) {
      return;
    }
    visiting.add(id);
    const node = byId.get(id);
    for (const next of node === undefined ? [] : edgesOf(node)) {
      visit(next);
    }
    visiting.delete(id);
    visited.add(id);
  };
  for (const node of nodes) {
    visit(node.id);
  }
};

const normalizeNodes = (
  nodes: readonly WorkGraphNode[],
): readonly WorkGraphNode[] =>
  nodes.map((node) => ({
    ...node,
    dependsOn: [...new Set(node.dependsOn)],
  }));

const checkGraph = (graph: WorkGraph): WorkGraph => {
  const nodes = normalizeNodes(graph.nodes);
  assertUnique(
    nodes.map((node) => node.id),
    "id",
  );
  assertUnique(
    nodes.flatMap((node) =>
      node.issueRef === undefined ? [] : [node.issueRef],
    ),
    "issue reference",
  );
  assertKnownEdges(nodes);
  assertContentSource(nodes);
  assertAcyclic(
    nodes,
    (node) => (node.parentId === undefined ? [] : [node.parentId]),
    "parent",
  );
  assertAcyclic(nodes, (node) => node.dependsOn, "dependency");
  return { ...graph, nodes };
};

const validateGraph = (
  graph: WorkGraph,
): Effect.Effect<WorkGraph, WorkGraphInvalidError> =>
  Effect.try({
    try: () => checkGraph(graph),
    catch: (error) => invalidFrom(error),
  });

/** Validate a decoded work graph, or fail with a readable reason. */
export const parseWorkGraph = (
  value: unknown,
): Effect.Effect<WorkGraph, WorkGraphInvalidError> =>
  Schema.decodeUnknown(workGraphSchema)(value).pipe(
    Effect.mapError((error) => invalidFrom(error)),
    Effect.flatMap((graph) => validateGraph(graph)),
  );

/** Decode and validate a work graph read from a JSON string. */
export const decodeWorkGraphJson = (
  text: string,
): Effect.Effect<WorkGraph, WorkGraphInvalidError> =>
  Schema.decodeUnknown(Schema.parseJson(workGraphSchema))(text).pipe(
    Effect.mapError((error) => invalidFrom(error)),
    Effect.flatMap((graph) => validateGraph(graph)),
  );
