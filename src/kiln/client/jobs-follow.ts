/**
 * Follow one job's SSE stream until it is terminal.
 *
 * The server replays the job's timeline from SQLite before tailing it, so a
 * reconnecting CLI sees every event it missed, not just the new ones.
 */

import { HttpClientRequest, HttpClientResponse } from "@effect/platform";
import type { HttpClient } from "@effect/platform";
import { Effect, Stream } from "effect";
import { z } from "zod";
import { decode, ensureOk, JobClientError, send } from "./jobs-http.js";
import type { JobsTarget } from "./jobs-http.js";

/** One job timeline event, as the SSE stream delivers it. */
export interface JobEvent {
  readonly id: number;
  readonly type: string;
  readonly timestamp: string;
  readonly data: Record<string, unknown>;
}

/** How a followed job ended. */
export interface JobEnd {
  readonly status: string;
  readonly error: string | undefined;
}

const jobEventSchema = z.object({
  id: z.number(),
  type: z.string(),
  timestamp: z.string(),
  data: z.record(z.string(), z.unknown()).default({}),
});

const doneSchema = z.object({ status: z.string() });

interface FollowState {
  event: string;
  data: string[];
  lastError: string | undefined;
  finalStatus: string | undefined;
}

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const dispatch = (
  state: FollowState,
  onEvent: (event: JobEvent) => Effect.Effect<void>,
): Effect.Effect<void, JobClientError> => {
  const { event: name } = state;
  const data = state.data.join("\n");
  state.event = "message";
  state.data = [];
  if (name === "done") {
    const parsed = doneSchema.safeParse(data === "" ? {} : parse(data));
    state.finalStatus = parsed.success ? parsed.data.status : "failed";
    return Effect.void;
  }
  if (data === "") {
    return Effect.void;
  }
  return Effect.gen(function* () {
    const event = yield* decode(jobEventSchema, parse(data), "job event");
    if (typeof event.data["error"] === "string") {
      state.lastError = event.data["error"];
    }
    yield* onEvent(event);
  });
};

const handleLine = (
  state: FollowState,
  line: string,
  onEvent: (event: JobEvent) => Effect.Effect<void>,
): Effect.Effect<void, JobClientError> => {
  if (line.startsWith("event:")) {
    state.event = line.slice("event:".length).trim();
    return Effect.void;
  }
  if (line.startsWith("data:")) {
    state.data.push(line.slice("data:".length).trim());
    return Effect.void;
  }
  return line === "" ? dispatch(state, onEvent) : Effect.void;
};

/**
 * Follow a job's events until it is terminal, calling `onEvent` for each.
 * Returns the final status and the last error the job reported.
 */
export const followJob = (
  target: JobsTarget,
  id: string,
  onEvent: (event: JobEvent) => Effect.Effect<void>,
): Effect.Effect<JobEnd, JobClientError, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const response = yield* send(
      target,
      HttpClientRequest.get(
        new URL(`/api/jobs/${encodeURIComponent(id)}/events`, target.url),
      ),
    );
    yield* ensureOk(response);
    const state: FollowState = {
      event: "message",
      data: [],
      lastError: undefined,
      finalStatus: undefined,
    };
    const bytes = HttpClientResponse.stream(Effect.succeed(response)).pipe(
      Stream.mapError(
        (cause) =>
          new JobClientError({
            message: `The event stream failed: ${cause.message}`,
          }),
      ),
    );
    const lines: Stream.Stream<string, JobClientError> = Stream.splitLines(
      Stream.decodeText(bytes),
    );
    yield* Stream.runForEach(lines, (line) => handleLine(state, line, onEvent));
    if (state.finalStatus === undefined) {
      // The server closed the stream without a `done` event: the daemon died or
      // the connection dropped. The job may still be running, so do not report
      // it as failed.
      return yield* new JobClientError({
        message:
          "The job's event stream ended before the job finished. The Kiln server may have stopped; the job is still recorded in its store.",
      });
    }
    return { status: state.finalStatus, error: state.lastError };
  });
