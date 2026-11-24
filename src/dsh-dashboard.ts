import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-host-webserver";
import { request as httpRequest } from "node:http";
import type { ClientRequest, IncomingMessage, ServerResponse } from "node:http";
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

function hasSameOrigin(request: IncomingMessage): boolean {
  const { origin, host } = request.headers;
  if (request.headers["sec-fetch-site"] === "cross-site") return false;
  if (origin === undefined) return true;
  const scheme =
    "encrypted" in request.socket && request.socket.encrypted
      ? "https"
      : "http";
  return origin === `${scheme}://${host ?? ""}`;
}

function unavailable(response: ServerResponse): void {
  if (response.destroyed || response.writableEnded) return;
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
}

function proxy(
  request: IncomingMessage,
  response: ServerResponse,
  port: number,
  token: string,
  active: Set<ClientRequest>,
  signal: AbortSignal | undefined,
): void {
  const url = new URL(request.url ?? "/", "http://localhost");
  if (url.pathname === "/kiln") {
    response.writeHead(308, { location: `/kiln/${url.search}` }).end();
    return;
  }

  const path = url.pathname.slice("/kiln".length);
  if (
    !url.pathname.startsWith("/kiln/") ||
    (path !== "/" &&
      !path.startsWith("/assets/") &&
      !path.startsWith("/api/")) ||
    path.startsWith("/api/internal/")
  ) {
    response.writeHead(404).end();
    return;
  }
  if (
    ((request.method !== "GET" && request.method !== "HEAD") ||
      path === "/api/pick-folder") &&
    !hasSameOrigin(request)
  ) {
    response.writeHead(403, { "cache-control": "no-store" }).end();
    return;
  }

  const {
    accept,
    "content-type": contentType,
    "content-length": contentLength,
  } = request.headers;
  const upstream = httpRequest(
    {
      hostname: "127.0.0.1",
      port,
      method: request.method,
      path: `${dashboardBridgePrefix}${path}${url.search}`,
      headers: {
        [dashboardBridgeHeader]: token,
        ...(accept === undefined ? {} : { accept }),
        ...(contentType === undefined ? {} : { "content-type": contentType }),
        ...(contentLength === undefined
          ? {}
          : { "content-length": contentLength }),
      },
    },
    (source) => {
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
      source.on("error", () => response.destroy());
      source.pipe(response);
    },
  );

  active.add(upstream);
  const disconnect = () => upstream.destroy();
  signal?.addEventListener("abort", disconnect, { once: true });
  upstream.once("close", () => {
    active.delete(upstream);
    signal?.removeEventListener("abort", disconnect);
  });
  upstream.once("error", () => unavailable(response));
  request.once("error", () => upstream.destroy());
  response.once("close", () => upstream.destroy());
  request.pipe(upstream);
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  const port = config?.port;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Configure the local Kiln dashboard port.");
  }
  const file = process.env.KILN_DSH_TOKEN_FILE;
  if (file === undefined || file === "") {
    throw new Error(
      "Set KILN_DSH_TOKEN_FILE to the Kiln dashboard bridge token file.",
    );
  }
  const token = await readDashboardBridgeToken(file);
  const active = new Set<ClientRequest>();
  ctx.effect(() => () => {
    for (const request of active) request.destroy();
  });
  ctx.effect(() =>
    ctx.webServer.register({
      kind: "prefix",
      path: "/kiln",
      auth: "required",
      handler: (request, response, peer) =>
        proxy(request, response, port, token, active, peer?.signal),
    }),
  );
  ctx.on("webserver/entry-url", (base, entries) => {
    entries.push({
      label: "Kiln dashboard",
      url: new URL("/kiln/", base).href,
      open: false,
    });
  });
}
