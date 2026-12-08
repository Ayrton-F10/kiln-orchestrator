/**
 * The transport and error shared by the CLI's job client and its event
 * follower: bearer-authenticated requests to the local Kiln server.
 */

import { HttpClient, HttpClientRequest } from "@effect/platform";
import type { HttpClientResponse } from "@effect/platform";
import { Data, Effect } from "effect";
import type { z } from "zod";

/** A request to the job API failed, or the server reported a job failure. */
export class JobClientError extends Data.TaggedError("JobClientError")<{
  readonly message: string;
}> {}

/** Where the job API lives and how to authenticate to it. */
export interface JobsTarget {
  readonly url: string;
  readonly token: string;
}

/** Send one request with the server's bearer token. */
export const send = (
  target: JobsTarget,
  request: HttpClientRequest.HttpClientRequest,
): Effect.Effect<
  HttpClientResponse.HttpClientResponse,
  JobClientError,
  HttpClient.HttpClient
> =>
  HttpClient.execute(
    HttpClientRequest.setHeader(
      request,
      "authorization",
      `Bearer ${target.token}`,
    ),
  ).pipe(
    Effect.mapError(
      (cause) =>
        new JobClientError({
          message: `Could not reach the Kiln server: ${cause.message}`,
        }),
    ),
  );

/** Read a response body as text. */
export const readText = (
  response: HttpClientResponse.HttpClientResponse,
): Effect.Effect<string, JobClientError> =>
  response.text.pipe(
    Effect.mapError(
      (cause) => new JobClientError({ message: cause.message }),
    ),
  );

/** Read a response body as JSON. */
export const readJson = (
  response: HttpClientResponse.HttpClientResponse,
): Effect.Effect<unknown, JobClientError> =>
  response.json.pipe(
    Effect.mapError(
      (cause) =>
        new JobClientError({
          message: `The Kiln server returned invalid JSON: ${cause.message}`,
        }),
    ),
  );

/** Fail with the server's message unless the response is a success. */
export const ensureOk = (
  response: HttpClientResponse.HttpClientResponse,
): Effect.Effect<HttpClientResponse.HttpClientResponse, JobClientError> => {
  if (response.status >= 200 && response.status < 300) {
    return Effect.succeed(response);
  }
  return readText(response).pipe(
    Effect.flatMap((text) =>
      Effect.fail(
        new JobClientError({
          message: `The Kiln server rejected the request (${String(response.status)}): ${text}`,
        }),
      ),
    ),
  );
};

/** Parse a JSON value with a schema, or fail naming what was expected. */
export const decode = <A>(
  schema: z.ZodType<A>,
  value: unknown,
  what: string,
): Effect.Effect<A, JobClientError> => {
  const parsed = schema.safeParse(value);
  return parsed.success
    ? Effect.succeed(parsed.data)
    : Effect.fail(
        new JobClientError({
          message: `The Kiln server returned an unexpected ${what}.`,
        }),
      );
};
