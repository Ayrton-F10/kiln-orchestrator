import type { Context } from "@deepseek-ai/cordis";
import type { WebEntryUrl } from "@deepseek-ai/dsh-host-webserver";
import { env } from "node:process";
import { request as httpRequest } from "node:http";
import type {
  ClientRequest,
  IncomingMessage,
  OutgoingHttpHeaders,
  ServerResponse,
} from "node:http";
import { TLSSocket } from "node:tls";
import {
  dashboardBridgeHeader,
  dashboardBridgePrefix,
  readDashboardBridgeToken,
} from "./dashboard/dsh-bridge.js";

export const name = "kiln-dashboard";
export const inject = ["webServer"];

export interface Config {
  readonly port: number;
}

const hasSameOrigin = (request: IncomingMessage): boolean => {
  const { origin, host } = request.headers;
  if (request.headers["sec-fetch-site"] === "cross-site") {
    return false;
  }
  if (origin === undefined) {
    return true;
  }
  const encrypted =
    request.socket instanceof TLSSocket && request.socket.encrypted;
  const scheme = encrypted ? "https" : "http";
  return origin === `${scheme}://${host ?? ""}`;
};

const unavailable = (response: ServerResponse): void => {
  if (response.destroyed || response.writableEnded) {
    return;
  }
  if (response.headersSent) {
    response.destroy();
    return;
  }
  response
    .writeHead(503, {
      "cache-control": "no-store",
      "content-type": "text/plain; charset=utf-8",
    })
    .end(
      "Kiln dashboard unavailable. Start the configured local Kiln dashboard.",
    );
};

/** Resolves the path to forward, or `undefined` when the route is not proxied. */
const resolveProxyPath = (url: URL): string | undefined => {
  if (!url.pathname.startsWith("/kiln/")) {
    return undefined;
  }
  const path = url.pathname.slice("/kiln".length);
  if (path.startsWith("/api/internal/")) {
    return undefined;
  }
  if (path === "/" || path.startsWith("/assets/") || path.startsWith("/api/")) {
    return path;
  }
  return undefined;
};

const needsSameOrigin = (method: string | undefined, path: string): boolean =>
  (method !== "GET" && method !== "HEAD") || path === "/api/pick-folder";

const upstreamHeaders = (
  request: IncomingMessage,
  token: string,
): OutgoingHttpHeaders => {
  const {
    accept,
    "content-type": contentType,
    "content-length": contentLength,
  } = request.headers;
  return {
    [dashboardBridgeHeader]: token,
    ...(accept === undefined ? {} : { accept }),
    ...(contentType === undefined ? {} : { "content-type": contentType }),
    ...(contentLength === undefined ? {} : { "content-length": contentLength }),
  };
};

const pipeUpstreamResponse = (
  source: IncomingMessage,
  response: ServerResponse,
): void => {
  if (source.headers[dashboardBridgeHeader] !== "accepted") {
    source.resume();
    unavailable(response);
    return;
  }
  const headers = {
    "cache-control": source.headers["cache-control"] ?? "no-store",
    ...(source.headers["content-type"] === undefined
      ? {}
      : { "content-type": source.headers["content-type"] }),
  };
  response.writeHead(source.statusCode ?? 502, headers);
  response.flushHeaders();
  source.on("error", () => {
    response.destroy();
  });
  source.pipe(response);
};

interface ProxyOptions {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly port: number;
  readonly token: string;
  readonly active: Set<ClientRequest>;
  readonly signal?: AbortSignal | undefined;
}

interface ForwardOptions extends ProxyOptions {
  readonly path: string;
  readonly url: URL;
}

const forward = (forwarded: ForwardOptions): void => {
  const { request, response, port, token, active, signal, path, url } =
    forwarded;
  const upstream = httpRequest(
    {
      hostname: "127.0.0.1",
      port,
      method: request.method,
      path: `${dashboardBridgePrefix}${path}${url.search}`,
      headers: upstreamHeaders(request, token),
    },
    (source) => {
      pipeUpstreamResponse(source, response);
    },
  );

  active.add(upstream);
  const disconnect = (): void => {
    upstream.destroy();
  };
  signal?.addEventListener("abort", disconnect, { once: true });
  upstream.once("close", () => {
    active.delete(upstream);
    signal?.removeEventListener("abort", disconnect);
  });
  upstream.once("error", () => {
    unavailable(response);
  });
  request.once("error", () => {
    upstream.destroy();
  });
  response.once("close", () => {
    upstream.destroy();
  });
  request.pipe(upstream);
};

const proxy = (options: ProxyOptions): void => {
  const { request, response } = options;
  const url = new URL(request.url ?? "/", "http://localhost");
  if (url.pathname === "/kiln") {
    response.writeHead(308, { location: `/kiln/${url.search}` }).end();
    return;
  }

  const path = resolveProxyPath(url);
  if (path === undefined) {
    response.writeHead(404).end();
    return;
  }
  if (needsSameOrigin(request.method, path) && !hasSameOrigin(request)) {
    response.writeHead(403, { "cache-control": "no-store" }).end();
    return;
  }
  forward({ ...options, path, url });
};

const registerDashboard = (
  ctx: Context,
  options: { readonly port: number; readonly token: string },
): void => {
  const { port, token } = options;
  const active = new Set<ClientRequest>();
  ctx.effect(() => () => {
    for (const request of active) {
      request.destroy();
    }
  });
  ctx.effect(() =>
    ctx.webServer.register({
      kind: "prefix",
      path: "/kiln",
      auth: "required",
      handler: (
        request,
        response,
        peer: { readonly signal?: AbortSignal | undefined } | undefined,
      ) => {
        proxy({
          request,
          response,
          port,
          token,
          active,
          signal: peer?.signal,
        });
      },
    }),
  );
  ctx.on("webserver/entry-url", (base, entries) => {
    const entry: WebEntryUrl = {
      label: "Kiln dashboard",
      url: new URL("/kiln/", base).href,
      open: false,
    };
    entries.push(entry);
  });
};

export const apply = (ctx: Context, config: Config): Promise<void> => {
  const port = config?.port;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    return Promise.reject(
      new Error("Configure the local Kiln dashboard port."),
    );
  }
  const file = env.KILN_DSH_TOKEN_FILE;
  if (file === undefined || file === "") {
    return Promise.reject(
      new Error(
        "Set KILN_DSH_TOKEN_FILE to the Kiln dashboard bridge token file.",
      ),
    );
  }
  return readDashboardBridgeToken(file).then((token) => {
    registerDashboard(ctx, { port, token });
    return undefined;
  });
};
