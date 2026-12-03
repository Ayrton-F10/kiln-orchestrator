import { Effect } from "effect";
import { z } from "zod";
import { json, parseJson, readBody, rejectForeignOrigin } from "./http.js";
import type { RouteContext } from "./route-types.js";

const orchestrationHistoryEdit = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add-tag"), tag: z.string().trim().min(1) }),
  z.object({ action: z.literal("remove-tag"), tag: z.string().trim().min(1) }),
  z.object({ action: z.literal("set-archived"), archived: z.boolean() }),
]);

const pathSegment = (url: URL): Effect.Effect<string> =>
  Effect.try(() =>
    decodeURIComponent(url.pathname.split("/").at(3) ?? ""),
  ).pipe(Effect.orElseSucceed(() => ""));

export const editOrchestrationHistory = (
  context: RouteContext,
  url: URL,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (
      rejectForeignOrigin(
        context,
        "History edits must come from the dashboard.",
      )
    ) {
      return;
    }
    const body = yield* readBody(context.request).pipe(
      Effect.orElseSucceed(() => ""),
    );
    const edit = orchestrationHistoryEdit.safeParse(parseJson(body));
    const workspace = context.state.getWorkspace(
      url.searchParams.get("cwd") ?? context.state.defaultWorkspace.cwd,
    );
    if (workspace === undefined) {
      json(context.response, 404, { error: "Workspace not found" });
      return;
    }
    const id = yield* Effect.try(() =>
      decodeURIComponent(url.pathname.split("/").at(3) ?? ""),
    ).pipe(Effect.orElseSucceed(() => undefined));
    if (id === undefined || !edit.success) {
      json(context.response, 400, { error: "Invalid tag or archive update" });
      return;
    }
    const result = context.state.editHistory(workspace, id, edit.data);
    json(context.response, result.status, result.body);
  });

export const serveState = (context: RouteContext, url: URL) =>
  Effect.gen(function* () {
    const workspace =
      context.state.getWorkspace(
        url.searchParams.get("cwd") ?? context.state.defaultWorkspace.cwd,
      ) ?? context.state.defaultWorkspace;
    const snapshot = yield* Effect.tryPromise(() =>
      context.state.snapshot(workspace),
    ).pipe(Effect.catchAll((error) => Effect.die(error)));
    json(context.response, 200, snapshot);
  });

export const serveEvents = (
  context: RouteContext,
  url: URL,
): Effect.Effect<void> =>
  Effect.sync(() => {
    const workspace =
      context.state.getWorkspace(
        url.searchParams.get("cwd") ?? context.state.defaultWorkspace.cwd,
      ) ?? context.state.defaultWorkspace;
    context.response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    context.response.write(": connected\n\n");
    context.state.subscribe(workspace, context.response);
  });

export const serveRerun = (context: RouteContext, url: URL) =>
  Effect.gen(function* () {
    if (rejectForeignOrigin(context, "Rerun must come from the dashboard.")) {
      return;
    }
    const workspace =
      context.state.getWorkspace(
        url.searchParams.get("cwd") ?? context.state.defaultWorkspace.cwd,
      ) ?? context.state.defaultWorkspace;
    const runId = yield* pathSegment(url);
    const result = yield* context.orchestration.rerun(
      workspace.registry.cwd,
      runId,
    );
    json(context.response, result.status, result.body);
  });

export const serveAbort = (
  context: RouteContext,
  url: URL,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (rejectForeignOrigin(context, "Abort must come from the dashboard.")) {
      return;
    }
    const workspace =
      context.state.getWorkspace(
        url.searchParams.get("cwd") ?? context.state.defaultWorkspace.cwd,
      ) ?? context.state.defaultWorkspace;
    const runId = yield* pathSegment(url);
    const result = context.orchestration.abort(workspace.registry.cwd, runId);
    json(context.response, result.status, result.body);
  });
