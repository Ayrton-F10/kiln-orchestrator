/**
 * Bearer-token checks shared by the token-authenticated localhost routes.
 *
 * The token is the one the bootstrap wrote to the discovery file, so only a
 * client that read it can publish or manage jobs. Comparison is constant-time.
 */

import { timingSafeEqual } from "node:crypto";
import type { RouteContext } from "../../dashboard/route-types.js";
import { json } from "../../dashboard/http.js";

const BEARER = "Bearer ";

/** Whether an authorization header carries this token. */
export const bearerMatches = (
  header: string | undefined,
  token: string,
): boolean => {
  if (header === undefined || !header.startsWith(BEARER)) {
    return false;
  }
  const provided = Buffer.from(header.slice(BEARER.length));
  const expected = Buffer.from(token);
  return (
    provided.length === expected.length && timingSafeEqual(provided, expected)
  );
};

/** Write a 401 and return false when the request carries no valid token. */
export const authorized = (context: RouteContext, token: string): boolean => {
  if (bearerMatches(context.request.headers.authorization, token)) {
    return true;
  }
  json(context.response, 401, { error: "Unauthorized" });
  return false;
};
