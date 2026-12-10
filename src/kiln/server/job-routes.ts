/**
 * The job API: submit, list, read, follow and control orchestration jobs.
 *
 * Token-authenticated on localhost with the same bearer the ingest routes use.
 * Events are served as SSE by replaying the job's append-only timeline from
 * SQLite and tailing it, so a CLI that reconnects after being closed misses
 * nothing.
 */

import { Duration, Effect } from "effect";
import { json, parseJson, readBody } from "../../dashboard/http.js";
import type { Route, RouteContext } from "../../dashboard/route-types.js";
import { isTerminalJobStatus } from "./job-types.js";
import type { JobStatus } from "./job-types.js";
import type { JobResult, JobService } from "./job-service-types.js";
import { authorized } from "./kiln-auth.js";
import { submitJobSchema } from "./job-payload.js";

/** How often the SSE tail asks the store for new events. */
const EVENT_POLL_MS = 500;

const JOB_EVENTS = /^\/api\/jobs\/(?<id>[^/]+)\/events$/u;
const JOB_ACTION = /^\/api\/jobs\/(?<id>[^/]+)\/(?<action>abort|rerun|retry)$/u;
const JOB_ONE = /^\/api\/jobs\/(?<id>[^/]+)$/u;

/** The service and token one job route set closes over. */
interface JobRouteInput {
  readonly service: JobService;
  readonly token: string;
}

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

const writeEvent = (context: RouteContext, payload: string): void => {
  context.response.write(`data: ${payload}\n\n`);
};

const writeDone = (context: RouteContext, status: JobStatus): void => {
  context.response.write(
    `event: done\ndata: ${JSON.stringify({ status })}\n\n`,
  );
};

/** What a tail remembers between polls. */
interface TailState {
  closed: boolean;
  cursor: number;
}

/** Write every new event; true when the job is terminal and the tail is over. */
const replayEvents = (
  context: RouteContext,
  input: { readonly service: JobService; readonly id: string },
  state: TailState,
): boolean => {
  for (const event of input.service.events(input.id, state.cursor)) {
    if (state.closed) {
      // The client went away mid-replay; stop rather than write to a dead
      // response.
      return true;
    }
    state.cursor = event.id;
    writeEvent(context, JSON.stringify(event));
  }
  const detail = input.service.get(input.id);
  if (detail !== undefined && !isTerminalJobStatus(detail.job.status)) {
    return false;
  }
  if (!state.closed) {
    writeDone(context, detail?.job.status ?? "failed");
  }
  return true;
};

/** Replay a job's timeline, then tail it until the job is terminal. */
const streamJobEvents = (
  context: RouteContext,
  url: URL,
  input: JobRouteInput,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (!authorized(context, input.token)) {
      return;
    }
    const id = matchId(url, JOB_EVENTS);
    if (id === undefined || input.service.get(id) === undefined) {
      json(context.response, 404, { error: "Job not found." });
      return;
    }
    context.response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    context.response.write(": connected\n\n");
    const after = Number(url.searchParams.get("after") ?? "0");
    const state: TailState = {
      closed: false,
      cursor: Number.isFinite(after) ? after : 0,
    };
    context.response.on("close", () => {
      state.closed = true;
    });
    // A write to a response the client already dropped can emit "error"; an
    // unhandled one would be an uncaught exception in the daemon.
    context.response.on("error", () => {
      state.closed = true;
    });
    for (;;) {
      if (
        state.closed ||
        replayEvents(context, { service: input.service, id }, state)
      ) {
        break;
      }
      yield* Effect.sleep(Duration.millis(EVENT_POLL_MS));
    }
    context.response.end();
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
  {
    method: "GET",
    matches: (url) => matchId(url, JOB_EVENTS) !== undefined,
    handle: (context, url) => streamJobEvents(context, url, input),
  },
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
