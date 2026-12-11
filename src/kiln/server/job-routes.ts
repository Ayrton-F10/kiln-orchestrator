/**
 * The job API: submit, list, read, follow and control orchestration jobs.
 *
 * Token-authenticated on localhost with the same bearer the ingest routes use.
 * Events are served as SSE by replaying the job's append-only timeline from
 * SQLite and tailing it, so a CLI that reconnects after being closed misses
 * nothing.
 */

import { Effect } from "effect";
import { json, parseJson, readBody } from "../../dashboard/http.js";
import type { Route, RouteContext } from "../../dashboard/route-types.js";
import type { JobResult, JobService } from "./job-service-types.js";
import { authorized } from "./kiln-auth.js";
import { submitJobSchema } from "./job-payload.js";
import { streamJobEvents } from "./job-routes-events.js";
import type { JobRouteInput } from "./job-routes-events.js";

const JOB_EVENTS = /^\/api\/jobs\/(?<id>[^/]+)\/events$/u;
const JOB_ACTION = /^\/api\/jobs\/(?<id>[^/]+)\/(?<action>abort|rerun|retry)$/u;
const JOB_ONE = /^\/api\/jobs\/(?<id>[^/]+)$/u;

/**
 * The URL-decoded id a pattern captures, or undefined. A malformed escape
 * (`GET /api/jobs/%/events`) must not throw: this runs while routes are
 * matched, outside the request's Effect, so an exception here would take the
 * daemon down.
 */
const matchId = (url: URL, pattern: RegExp): string | undefined => {
  const id = pattern.exec(url.pathname)?.groups?.["id"];
  if (id === undefined) {
    return undefined;
  }
  try {
    return decodeURIComponent(id);
  } catch {
    return undefined;
  }
};

const respond = (context: RouteContext, result: JobResult): void => {
  if (!result.ok) {
    json(context.response, result.status, { error: result.error });
    return;
  }
  json(context.response, 202, {
    id: result.job.id,
    status: result.job.status,
    orchestrationId: result.job.payload.orchestrationId,
  });
};

const readJsonBody = (context: RouteContext): Effect.Effect<unknown> =>
  readBody(context.request).pipe(
    Effect.map(parseJson),
    Effect.orElseSucceed(() => undefined),
  );

const submitJob = (context: RouteContext, input: JobRouteInput) =>
  Effect.gen(function* () {
    if (!authorized(context, input.token)) {
      return;
    }
    const parsed = submitJobSchema.safeParse(yield* readJsonBody(context));
    if (!parsed.success) {
      json(context.response, 400, { error: "Invalid job" });
      return;
    }
    const { cwd, taskFile, flags, name, idempotencyKey } = parsed.data;
    respond(
      context,
      input.service.submit({
        payload: {
          cwd,
          taskFile,
          flags: flags ?? {},
          ...(name === undefined ? {} : { name }),
        },
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      }),
    );
  });

/** The most jobs one list request may return. */
const MAX_LIST_LIMIT = 200;

const listJobs = (
  context: RouteContext,
  url: URL,
  service: JobService,
): void => {
  const requested = Number(url.searchParams.get("limit") ?? "50");
  const limit = Number.isFinite(requested)
    ? Math.min(MAX_LIST_LIMIT, Math.max(1, Math.floor(requested)))
    : 50;
  json(context.response, 200, { jobs: service.list(limit) });
};

const readJob = (
  context: RouteContext,
  id: string,
  service: JobService,
): void => {
  const detail = service.get(id);
  if (detail === undefined) {
    json(context.response, 404, { error: "Job not found." });
    return;
  }
  json(context.response, 200, detail);
};

const actOnJob = (
  context: RouteContext,
  url: URL,
  input: JobRouteInput,
): Effect.Effect<void> => {
  if (authorized(context, input.token)) {
    const id = matchId(url, JOB_ACTION);
    const action = JOB_ACTION.exec(url.pathname)?.groups?.["action"];
    const actions: Record<string, (jobId: string) => JobResult> = {
      abort: input.service.abort,
      rerun: input.service.rerun,
      retry: input.service.retry,
    };
    const run = action === undefined ? undefined : actions[action];
    if (id === undefined || run === undefined) {
      json(context.response, 404, { error: "Job not found." });
    } else {
      respond(context, run(id));
    }
  }
  return Effect.void;
};

/** The route that follows one job's event stream. */
const eventsRoute = (input: JobRouteInput): Route => ({
  method: "GET",
  matches: (url) => matchId(url, JOB_EVENTS) !== undefined,
  handle: (context, url) => {
    const id = matchId(url, JOB_EVENTS);
    return id === undefined
      ? Effect.void
      : streamJobEvents(context, input, {
          id,
          after: Number(url.searchParams.get("after") ?? "0"),
        });
  },
});

/** The job routes, matched ahead of the dashboard's built-in table. */
export const jobRoutes = (input: JobRouteInput): readonly Route[] => [
  {
    method: "GET",
    matches: (url) => url.pathname === "/api/metrics",
    handle: (context) => {
      if (authorized(context, input.token)) {
        json(context.response, 200, input.service.metrics());
      }
      return Effect.void;
    },
  },
  {
    method: "POST",
    matches: (url) => url.pathname === "/api/jobs",
    handle: (context) => submitJob(context, input),
  },
  {
    method: "GET",
    matches: (url) => url.pathname === "/api/jobs",
    handle: (context, url) => {
      if (authorized(context, input.token)) {
        listJobs(context, url, input.service);
      }
      return Effect.void;
    },
  },
  eventsRoute(input),
  {
    method: "POST",
    matches: (url) => matchId(url, JOB_ACTION) !== undefined,
    handle: (context, url) => actOnJob(context, url, input),
  },
  {
    method: "GET",
    matches: (url) => matchId(url, JOB_ONE) !== undefined,
    handle: (context, url) => {
      if (authorized(context, input.token)) {
        readJob(context, matchId(url, JOB_ONE) ?? "", input.service);
      }
      return Effect.void;
    },
  },
];
