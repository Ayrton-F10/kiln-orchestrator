import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { z } from "zod";

import { json, parseJson, readBody, rejectForeignOrigin } from "./http.js";
import { ensureInitialized } from "./initialize.js";
import type { RouteContext } from "./route-types.js";
import { JjError } from "../kiln/jj/service.js";
import type { RemoveWorkspaceResult } from "./workspace.js";

const addBody = z.object({ cwd: z.string().optional() });

const openWorkspace = (
  context: RouteContext,
  cwd: string,
): Effect.Effect<void, JjError> =>
  Effect.tryPromise(() => context.state.addWorkspace(cwd)).pipe(
    Effect.mapError(
      (error) =>
        new JjError({
          message: `Could not open workspace: ${
            error instanceof Error ? error.message : String(error)
          }`,
          args: [],
        }),
    ),
    Effect.map((workspace) => {
      json(context.response, 201, {
        cwd: workspace.cwd,
        label: workspace.label,
      });
      return undefined;
    }),
    Effect.asVoid,
  );

const addWorkspace = (
  context: RouteContext,
): Effect.Effect<void, JjError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const body = yield* readBody(context.request).pipe(
      Effect.orElseSucceed(() => ""),
    );
    const parsed = addBody.safeParse(parseJson(body));
    if (!parsed.success || parsed.data.cwd === undefined) {
      json(context.response, 400, { error: "cwd is required" });
      return;
    }
    const cwd = parsed.data.cwd.trim();
    if (cwd === "") {
      json(context.response, 400, { error: "cwd is required" });
      return;
    }
    if (context.state.getWorkspace(cwd) !== undefined) {
      json(context.response, 409, { error: "Workspace already exists" });
      return;
    }
    const fs = yield* FileSystem.FileSystem;
    const isDirectory = yield* fs
      .exists(cwd)
      .pipe(Effect.orElseSucceed(() => false));
    if (!isDirectory) {
      json(context.response, 400, { error: "Directory does not exist" });
      return;
    }
    // A folder the dashboard has not seen yet is initialized before it is
    // opened, so a fresh project works without a terminal detour.
    yield* ensureInitialized(cwd);
    yield* openWorkspace(context, cwd);
  });

const removalResponse = (
  result: RemoveWorkspaceResult,
): { readonly status: number; readonly body: unknown } => {
  switch (result.status) {
    case "removed": {
      return { status: 200, body: { ok: true } };
    }
    case "not-found": {
      return { status: 404, body: { error: "Workspace not found" } };
    }
    case "default": {
      return {
        status: 400,
        body: { error: "Cannot remove default workspace" },
      };
    }
    case "conflict": {
      return { status: 409, body: { error: result.error } };
    }
    case "failed": {
      return { status: 500, body: { error: result.error } };
    }
  }
};

const removeWorkspace = (context: RouteContext, cwd: string | null) => {
  const defaultCwd = context.state.defaultWorkspace.cwd;
  if (cwd === null || cwd === defaultCwd) {
    json(context.response, 400, { error: "Cannot remove default workspace" });
    return Effect.void;
  }
  return Effect.tryPromise(() => context.state.removeWorkspace(cwd)).pipe(
    Effect.catchAll((error) => Effect.die(error)),
    Effect.map((result) => {
      const response = removalResponse(result);
      json(context.response, response.status, response.body);
      return undefined;
    }),
  );
};

export const serveWorkspaces = (
  context: RouteContext,
  url: URL,
): Effect.Effect<void, JjError, FileSystem.FileSystem> => {
  if (context.request.method === "GET") {
    return Effect.sync(() => {
      json(context.response, 200, [...context.state.listWorkspaces().values()]);
    });
  }
  if (rejectForeignOrigin(context)) {
    return Effect.void;
  }
  if (context.request.method === "POST") {
    return addWorkspace(context);
  }
  return removeWorkspace(context, url.searchParams.get("cwd"));
};
