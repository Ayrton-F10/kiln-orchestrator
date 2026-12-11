/**
 * Read-only job views for the dashboard UI.
 *
 * The token API is for the CLI. The browser has no bearer token, so the run
 * detail reads one job's attempts and incidents from a same-origin route. It
 * is read-only and rejects a foreign origin; mutations stay on the token API.
 */

import { Effect } from "effect";
import { json, rejectForeignOrigin } from "../../dashboard/http.js";
import type { Route } from "../../dashboard/route-types.js";
import type { JobService } from "./job-service-types.js";

/** A job id is the orchestration id the run detail already knows. */
const JOB_BY_ORCHESTRATION = /^\/api\/jobs\/by-orchestration\/(?<id>[^/]+)$/u;

const decodeId = (url: URL): string | undefined => {
  const raw = JOB_BY_ORCHESTRATION.exec(url.pathname)?.groups?.["id"];
  if (raw === undefined) {
    return undefined;
  }
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
};

/** The dashboard's job detail route, mounted ahead of the token job routes. */
export const jobUiRoutes = (input: {
  readonly service: JobService;
}): readonly Route[] => [
  {
    method: "GET",
    matches: (url) => JOB_BY_ORCHESTRATION.test(url.pathname),
    handle: (context, url) =>
      Effect.sync(() => {
        if (
          rejectForeignOrigin(
            context,
            "Job details must come from the dashboard.",
          )
        ) {
          return;
        }
        const id = decodeId(url);
        const detail = id === undefined ? undefined : input.service.get(id);
        if (detail === undefined) {
          json(context.response, 404, { error: "Job not found." });
          return;
        }
        json(context.response, 200, detail);
      }),
  },
];
