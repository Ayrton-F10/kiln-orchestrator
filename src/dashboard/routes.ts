import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { json } from "./http.js";
import { routes } from "./route-table.js";
import type { RouteContext } from "./route-types.js";

const notFound = (context: RouteContext): Effect.Effect<void> =>
  Effect.sync(() => {
    json(context.response, 404, { error: "Not found" });
  });

const match = (method: string, url: URL) =>
  routes.find((route) => route.method === method && route.matches(url));

export const handleRequest = (
  context: RouteContext,
): Effect.Effect<void, never, FileSystem.FileSystem> => {
  const url = new URL(context.request.url ?? "/", "http://localhost");
  const route = match(context.request.method ?? "GET", url);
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
