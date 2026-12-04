import { Effect } from "effect";
import { json } from "./http.js";
import { listProjectIssues } from "./project-issues.js";
import type { RouteContext } from "./route-types.js";

/**
 * `GET /api/issues`: the workspace's open issues, or the explanation for why
 * they cannot be read. Always 200 so the dashboard can render the explanation.
 */
export const serveIssues = (
  context: RouteContext,
  cwd: string,
): Effect.Effect<void> =>
  Effect.promise(() => listProjectIssues(cwd)).pipe(
    Effect.map((result) => {
      json(context.response, 200, result);
      return undefined;
    }),
  );
