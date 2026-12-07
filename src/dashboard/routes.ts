import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { json } from "./http.js";
import { routes } from "./route-table.js";
import type { Route, RouteContext } from "./route-types.js";

const notFound = (context: RouteContext): Effect.Effect<void> =>
  Effect.sync(() => {
    json(context.response, 404, { error: "Not found" });
  });

const match = (method: string, url: URL, table: readonly Route[]) =>
  table.find((route) => route.method === method && route.matches(url));

export const handleRequest = (
  context: RouteContext,
  extraRoutes: readonly Route[] = [],
): Effect.Effect<void, never, FileSystem.FileSystem> => {
  const url = new URL(context.request.url ?? "/", "http://localhost");
  const method = context.request.method ?? "GET";
  // Extra routes win, so a caller can add or override a path without moving the
  // built-in table.
  const route = match(method, url, extraRoutes) ?? match(method, url, routes);
  const effect =
    route === undefined ? notFound(context) : route.handle(context, url);
  return effect.pipe(
    Effect.catchAllCause((cause) =>
      Effect.sync(() => {
        json(context.response, 500, { error: String(cause) });
      }),
    ),
  );
};
