import type { IncomingMessage, ServerResponse } from "node:http";
import { Effect } from "effect";
import { isDashboardOrigin } from "./origin-guard.js";
import type { OriginGuardOptions } from "./origin-guard.js";

/** Write a JSON response with the dashboard's no-store headers. */
export const json = (
  response: ServerResponse,
  status: number,
  data: unknown,
): void => {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(data));
};

/**
 * Reject a request whose `Origin` is not the dashboard. When the request is
 * cross-origin, writes a 403 JSON response and returns `true`; otherwise leaves
 * the response untouched and returns `false`. Does not read the request body or
 * mutate any state, so a handler can call it before doing any work.
 */
export const rejectForeignOrigin = (
  context: {
    readonly request: IncomingMessage;
    readonly response: ServerResponse;
  },
  message?: string,
  options: OriginGuardOptions = {},
): boolean => {
  if (isDashboardOrigin(context.request, options)) {
    return false;
  }
  json(context.response, 403, {
    error: message ?? "Request must come from the dashboard.",
  });
  return true;
};

/** Read a request body as UTF-8. */
export const readBody = (
  request: IncomingMessage,
): Effect.Effect<string, Error> =>
  Effect.async<string, Error>((resume) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      resume(Effect.succeed(Buffer.concat(chunks).toString("utf8")));
    });
    request.on("error", (error) => {
      resume(Effect.fail(error));
    });
  });

/** Parse JSON, returning undefined instead of throwing on malformed input. */
export const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** Whether a state-changing request came from this dashboard's own origin. */
export const isSameOrigin = (request: IncomingMessage): boolean => {
  const { origin, host } = request.headers;
  return origin === undefined || origin === `http://${host ?? ""}`;
};

export const hasCode = (error: unknown, code: string): boolean => {
  if (error instanceof Error && "code" in error && error.code === code) {
    return true;
  }
  return error instanceof Error && "cause" in error
    ? hasCode(error.cause, code)
    : false;
};
