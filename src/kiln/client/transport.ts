/**
 * The HTTP transport the remote dashboard uses. It talks to the server through
 * Effect's `HttpClient` (so the client never calls the global `fetch`) and
 * turns every failure into one tagged error.
 */

import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
} from "@effect/platform";
import { Data, Effect, ManagedRuntime } from "effect";

/** A server to talk to: how to reach it and the token to present. */
export interface RemoteTarget {
  /** Base URL the discovery file advertises. */
  readonly url: string;
  /** Bearer token the server wrote to its discovery entry. */
  readonly token: string;
}

/** A request the remote dashboard could not build, send or get accepted. */
export class RemoteRequestError extends Data.TaggedError("RemoteRequestError")<{
  readonly message: string;
}> {}

/** One request to the server. */
export interface RequestInput {
  readonly target: RemoteTarget;
  readonly method: "POST" | "DELETE";
  readonly path: string;
  readonly body?: unknown;
}

const runtime = ManagedRuntime.make(FetchHttpClient.layer);

const request = (
  input: RequestInput,
): Effect.Effect<void, RemoteRequestError, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const { target, method, path, body } = input;
    const url = new URL(path, target.url);
    const headers = { authorization: `Bearer ${target.token}` };
    const base =
      method === "POST"
        ? HttpClientRequest.post(url, { headers })
        : HttpClientRequest.del(url, { headers });
    const built =
      body === undefined
        ? base
        : yield* HttpClientRequest.bodyJson(base, body).pipe(
            Effect.mapError(
              (cause) =>
                new RemoteRequestError({
                  message: `Could not encode the request (${cause._tag}).`,
                }),
            ),
          );
    const response = yield* client.execute(built).pipe(
      Effect.mapError(
        (cause) =>
          new RemoteRequestError({
            message: `Could not reach the Kiln server: ${cause.message}`,
          }),
      ),
    );
    if (response.status < 200 || response.status >= 300) {
      return yield* new RemoteRequestError({
        message: `The Kiln server rejected ${path} with ${String(response.status)}.`,
      });
    }
  });

/** Send one request, resolving when the server accepts it. */
export const sendRequest = (input: RequestInput): Promise<void> =>
  runtime.runPromise(request(input));
