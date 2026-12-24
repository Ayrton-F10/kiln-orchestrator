import { Effect } from "effect";
import { request as httpRequest } from "node:http";
import type { IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { cascadeError } from "./config.js";
import type { CascadeError } from "./config.js";

export interface CascadeHttpResponse {
  readonly status: number;
  readonly body: string;
}

type ResponseCallback = (
  effect: Effect.Effect<CascadeHttpResponse, CascadeError>,
) => void;

const TIMEOUT_MS = 15_000;

const parseUrl = (value: string): URL | undefined => {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
};

const onResponse = (
  incoming: IncomingMessage,
  resume: ResponseCallback,
  unreachableMessage: string,
): void => {
  const chunks: Buffer[] = [];
  incoming.on("data", (chunk: Buffer) => {
    chunks.push(chunk);
  });
  incoming.on("end", () => {
    resume(
      Effect.succeed({
        status: incoming.statusCode ?? 0,
        body: Buffer.concat(chunks).toString("utf8"),
      }),
    );
  });
  incoming.on("error", () => {
    resume(Effect.fail(cascadeError("network", unreachableMessage)));
  });
};

const sendRequest = (
  url: URL,
  params: {
    readonly method: "GET" | "POST";
    readonly headers: Readonly<Record<string, string>>;
    readonly body?: string;
    readonly unreachableMessage: string;
  },
  resume: ResponseCallback,
): void => {
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  const outgoing = request(
    url,
    { method: params.method, headers: { ...params.headers } },
    (incoming) => {
      onResponse(incoming, resume, params.unreachableMessage);
    },
  );
  outgoing.setTimeout(TIMEOUT_MS, () => {
    outgoing.destroy();
  });
  outgoing.on("error", () => {
    resume(Effect.fail(cascadeError("network", params.unreachableMessage)));
  });
  if (params.body !== undefined) {
    outgoing.write(params.body);
  }
  outgoing.end();
};

/** Send one HTTP request to Cascade and collect its response body. */
export const cascadeHttpRequest = (params: {
  readonly url: string;
  readonly method: "GET" | "POST";
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly unreachableMessage: string;
}): Effect.Effect<CascadeHttpResponse, CascadeError> => {
  const url = parseUrl(params.url);
  if (url === undefined) {
    return Effect.fail(cascadeError("request", params.unreachableMessage));
  }
  return Effect.async<CascadeHttpResponse, CascadeError>((resume) => {
    sendRequest(url, params, resume);
    return Effect.void;
  });
};
