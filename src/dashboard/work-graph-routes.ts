import type { FileSystem } from "@effect/platform";
import { Effect, Option, Schema } from "effect";
import { isSameOrigin, json, readBody } from "./http.js";
import type { RouteContext } from "./route-types.js";
import { now } from "./run-factory.js";
import {
  emptyWorkGraph,
  WorkGraphConflictError,
  WorkGraphInvalidError,
  WorkGraphLockedError,
  replaceWorkGraphRequestSchema,
} from "./work-graph.js";
import type { WorkGraphError } from "./work-graph.js";
import { readWorkGraph, replaceWorkGraph } from "./work-graph-store.js";

const registryFor = (context: RouteContext, url: URL) => {
  const workspace =
    context.state.getWorkspace(
      url.searchParams.get("cwd") ?? context.state.defaultWorkspace.cwd,
    ) ?? context.state.defaultWorkspace;
  return workspace.registry;
};

const statusFor = (error: WorkGraphError): number => {
  if (error instanceof WorkGraphConflictError) {
    return 409;
  }
  if (error instanceof WorkGraphLockedError) {
    return 423;
  }
  if (error instanceof WorkGraphInvalidError) {
    return 400;
  }
  return 500;
};

type ReplaceRequest = Schema.Schema.Type<typeof replaceWorkGraphRequestSchema>;

const decodeRequest = (
  body: string,
): Effect.Effect<Option.Option<ReplaceRequest>> =>
  Schema.decodeUnknown(Schema.parseJson(replaceWorkGraphRequestSchema))(
    body,
  ).pipe(
    Effect.map(Option.some),
    Effect.catchAll(() => Effect.succeed(Option.none())),
  );

/** `GET /api/work-graph`: the workspace's saved graph, plus why it is unreadable. */
export const serveWorkGraph = (
  context: RouteContext,
  url: URL,
): Effect.Effect<void, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const registry = registryFor(context, url);
    const result = yield* readWorkGraph(registry.cwd).pipe(
      Effect.map((graph) => ({
        graph,
        error: undefined as string | undefined,
      })),
      Effect.catchAll((error) =>
        Effect.succeed({ graph: emptyWorkGraph(), error: error.message }),
      ),
    );
    json(context.response, 200, {
      graph: result.graph,
      ...(result.error === undefined ? {} : { error: result.error }),
    });
  });

/** `PUT /api/work-graph`: replace the nodes against an expected revision. */
export const serveReplaceWorkGraph = (
  context: RouteContext,
  url: URL,
): Effect.Effect<void, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const registry = registryFor(context, url);
    if (!isSameOrigin(context.request)) {
      json(context.response, 403, {
        error: "The work graph must be updated from the dashboard.",
      });
      return;
    }
    const body = yield* readBody(context.request).pipe(
      Effect.orElseSucceed(() => ""),
    );
    const request = yield* decodeRequest(body);
    if (Option.isNone(request)) {
      json(context.response, 400, {
        error: "Could not read the work-graph update.",
      });
      return;
    }
    const result = yield* replaceWorkGraph(
      registry.cwd,
      request.value.nodes,
      request.value.expectedRevision,
    ).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          registry.publish({
            type: "work_graph_updated",
            runId: "work-graph",
            timestamp: now(),
          });
        }),
      ),
      Effect.match({
        onFailure: (error) => ({
          status: statusFor(error),
          body: { error: error.message },
        }),
        onSuccess: (graph) => ({ status: 200, body: { graph } }),
      }),
    );
    json(context.response, result.status, result.body);
  });
