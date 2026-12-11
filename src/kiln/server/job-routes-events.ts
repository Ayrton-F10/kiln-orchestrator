/**
 * The job event stream: replay a job's timeline from SQLite, then tail it until
 * the job is terminal. Kept apart from the request routes so the tail's state
 * and its idle keep-alive stay together.
 */

import { Clock, Duration, Effect } from "effect";
import { json } from "../../dashboard/http.js";
import type { RouteContext } from "../../dashboard/route-types.js";
import { isTerminalJobStatus } from "./job-types.js";
import type { JobStatus } from "./job-types.js";
import { authorized } from "./kiln-auth.js";
import type { JobService } from "./job-service-types.js";

/** How often the SSE tail asks the store for new events. */
const EVENT_POLL_MS = 500;

/**
 * How often an idle job stream writes an SSE comment.
 *
 * A job's timeline is sparse: a long implementer phase publishes no job-level
 * event for minutes. Node's HTTP client (undici) aborts a response body after
 * 300s without data, so a silent stream would drop the CLI follower mid-job.
 * The comment is ignored by every SSE parser and keeps the body warm.
 */
const KEEP_ALIVE_MS = 15_000;

/** The service and token one job route set closes over. */
export interface JobRouteInput {
  readonly service: JobService;
  readonly token: string;
  /** Idle interval before an SSE comment; defaults to {@link KEEP_ALIVE_MS}. */
  readonly keepAliveMs?: number;
}

/** One stream request: the job to follow and the last event already seen. */
export interface JobEventsRequest {
  readonly id: string;
  readonly after: number;
}

/** What a tail remembers between polls. */
interface TailState {
  closed: boolean;
  cursor: number;
  /** When the response last carried an event or a comment. */
  lastWrite: number;
  /** The current time, set once per poll. */
  now: number;
}

const writeEvent = (context: RouteContext, payload: string): void => {
  context.response.write(`data: ${payload}\n\n`);
};

const writeDone = (context: RouteContext, status: JobStatus): void => {
  context.response.write(
    `event: done\ndata: ${JSON.stringify({ status })}\n\n`,
  );
};

/** Write every new event; true when the job is terminal and the tail is over. */
const replayEvents = (
  context: RouteContext,
  target: { readonly service: JobService; readonly id: string },
  state: TailState,
): boolean => {
  for (const event of target.service.events(target.id, state.cursor)) {
    if (state.closed) {
      // The client went away mid-replay; stop rather than write to a dead
      // response.
      return true;
    }
    state.cursor = event.id;
    state.lastWrite = state.now;
    writeEvent(context, JSON.stringify(event));
  }
  const detail = target.service.get(target.id);
  if (detail !== undefined && !isTerminalJobStatus(detail.job.status)) {
    return false;
  }
  if (!state.closed) {
    state.lastWrite = state.now;
    writeDone(context, detail?.job.status ?? "failed");
  }
  return true;
};

/** Write an SSE comment when the stream has been quiet for too long. */
const keepAliveIfIdle = (
  context: RouteContext,
  state: TailState,
  keepAliveMs: number,
): void => {
  if (state.now - state.lastWrite < keepAliveMs) {
    return;
  }
  state.lastWrite = state.now;
  context.response.write(": keep-alive\n\n");
};

/** Replay a job's timeline, then tail it until the job is terminal. */
export const streamJobEvents = (
  context: RouteContext,
  input: JobRouteInput,
  request: JobEventsRequest,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (!authorized(context, input.token)) {
      return;
    }
    if (input.service.get(request.id) === undefined) {
      json(context.response, 404, { error: "Job not found." });
      return;
    }
    context.response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    context.response.write(": connected\n\n");
    const keepAliveMs = input.keepAliveMs ?? KEEP_ALIVE_MS;
    const state: TailState = {
      closed: false,
      cursor: Number.isFinite(request.after) ? request.after : 0,
      lastWrite: yield* Clock.currentTimeMillis,
      now: 0,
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
      state.now = yield* Clock.currentTimeMillis;
      if (
        state.closed ||
        replayEvents(context, { service: input.service, id: request.id }, state)
      ) {
        break;
      }
      keepAliveIfIdle(context, state, keepAliveMs);
      yield* Effect.sleep(Duration.millis(EVENT_POLL_MS));
    }
    context.response.end();
  });
