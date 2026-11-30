import { timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";

export const dashboardBridgePrefix = "/__kiln_dsh";
export const dashboardBridgeHeader = "x-kiln-dsh-token";

export const readDashboardBridgeToken = (file: string): Promise<string> =>
  readFile(file, "utf8").then((contents) => {
    const token = contents.trim();
    if (!/^[A-Za-z0-9_-]{32,}$/u.test(token)) {
      throw new Error(
        "The Kiln dsh token file must contain at least 32 URL-safe characters.",
      );
    }
    return token;
  });

export const admitDashboardBridge = (
  request: IncomingMessage,
  response: ServerResponse,
  token: string | undefined,
): boolean => {
  const target = request.url ?? "/";
  if (!target.startsWith(`${dashboardBridgePrefix}/`)) {
    return true;
  }

  const supplied = request.headers[dashboardBridgeHeader];
  const allowed =
    typeof supplied === "string" &&
    token !== undefined &&
    Buffer.byteLength(supplied) === Buffer.byteLength(token) &&
    timingSafeEqual(Buffer.from(supplied), Buffer.from(token));
  if (!allowed) {
    response.writeHead(404, { "cache-control": "no-store" }).end();
    return false;
  }

  response.setHeader(dashboardBridgeHeader, "accepted");
  request.url = target.slice(dashboardBridgePrefix.length);
  return true;
};
