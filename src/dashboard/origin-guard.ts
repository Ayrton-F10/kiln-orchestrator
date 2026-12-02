import type { IncomingMessage } from "node:http";

type Headers = IncomingMessage["headers"];
type OriginInput = IncomingMessage | Headers;

/** How the guard decides which origins may mutate the dashboard. */
export interface OriginGuardOptions {
  /**
   * Exact origins the dashboard is served from, such as
   * `["https://kiln.example.com"]`. When set, an `Origin` must match one of
   * these and the request's `Host` is not trusted. Use this behind a proxy or
   * on a non-loopback deployment.
   */
  readonly allowedOrigins?: readonly string[];
  /**
   * `Host` header values the dashboard accepts, such as
   * `["kiln.internal:8443"]`. When omitted, only loopback hosts are accepted,
   * because the dashboard listens on `127.0.0.1`.
   */
  readonly allowedHosts?: readonly string[];
  /** Scheme to expect when the request cannot say. Defaults to the request's. */
  readonly scheme?: "http" | "https";
}

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

const isRequest = (input: OriginInput): input is IncomingMessage =>
  "socket" in input && "headers" in input;

const headersOf = (input: OriginInput): Headers =>
  isRequest(input) ? input.headers : input;

const firstHeader = (
  value: string | readonly string[] | undefined,
): string | undefined => (typeof value === "string" ? value : value?.[0]);

/** Parse an absolute `http(s)` URL, returning `undefined` for anything else. */
const parseHttpUrl = (value: string): URL | undefined => {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url
      : undefined;
  } catch {
    return undefined;
  }
};

const socketEncrypted = (
  socket: IncomingMessage["socket"],
): boolean | undefined => {
  if (!("encrypted" in socket)) {
    return undefined;
  }
  const { encrypted } = socket;
  return typeof encrypted === "boolean" ? encrypted : undefined;
};

/**
 * The scheme the browser saw, from the proxy's `X-Forwarded-Proto` or the
 * socket's TLS state. A plain loopback dashboard has no forwarded header and an
 * unencrypted socket, so it stays on `http`.
 */
const requestScheme = (
  request: IncomingMessage | undefined,
  options: OriginGuardOptions,
): "http" | "https" => {
  if (options.scheme !== undefined) {
    return options.scheme;
  }
  if (request === undefined) {
    return "http";
  }
  const forwarded = firstHeader(request.headers["x-forwarded-proto"]);
  const proto = forwarded?.split(",")[0]?.trim().toLowerCase();
  if (proto === "https" || proto === "http") {
    return proto;
  }
  const encrypted = socketEncrypted(request.socket);
  return encrypted === true ? "https" : "http";
};

const isLoopbackHostname = (hostname: string): boolean =>
  LOOPBACK_HOSTNAMES.has(hostname.toLowerCase());

const matchesAllowedOrigin = (
  actual: URL,
  allowedOrigins: readonly string[],
): boolean =>
  allowedOrigins.some(
    (allowed) => parseHttpUrl(allowed)?.origin === actual.origin,
  );

const matchesAllowedHost = (
  expected: URL,
  allowedHosts: readonly string[],
): boolean =>
  allowedHosts.some((allowed) => {
    const candidate = parseHttpUrl(`${expected.protocol}//${allowed}`);
    return candidate?.host === expected.host;
  });

const matchesConfiguredOrigin = (
  actual: URL,
  options: OriginGuardOptions,
): boolean | undefined => {
  const { allowedOrigins } = options;
  if (allowedOrigins === undefined || allowedOrigins.length === 0) {
    return undefined;
  }
  return matchesAllowedOrigin(actual, allowedOrigins);
};

const matchesDashboardHost = (params: {
  readonly actual: URL;
  readonly headers: Headers;
  readonly input: OriginInput;
  readonly options: OriginGuardOptions;
}): boolean => {
  const { actual, headers, input, options } = params;
  const host = firstHeader(headers.host);
  if (host === undefined || host.trim() === "") {
    return false;
  }
  const request = isRequest(input) ? input : undefined;
  const scheme = requestScheme(request, options);
  const expected = parseHttpUrl(`${scheme}://${host.trim()}`);
  if (expected === undefined) {
    return false;
  }
  const { allowedHosts } = options;
  const trustedHost =
    allowedHosts !== undefined && allowedHosts.length > 0
      ? matchesAllowedHost(expected, allowedHosts)
      : isLoopbackHostname(expected.hostname);
  return trustedHost && actual.origin === expected.origin;
};

/**
 * Whether a dashboard request came from the dashboard itself.
 *
 * - A browser request marked `Sec-Fetch-Site: cross-site` is always rejected.
 * - A request with no `Origin` (same-origin navigation, `curl`, or another
 *   non-browser caller) is accepted.
 * - An `Origin` must match the dashboard origin. The scheme is taken from the
 *   request rather than hardcoded to `http`, so a TLS-terminating proxy works.
 * - The `Host` is not trusted blindly: callers either pin `allowedOrigins` or
 *   let the guard check `Host` against a loopback allowlist. This blocks DNS
 *   rebinding, where an attacker page resolves its own hostname to `127.0.0.1`
 *   and sends a matching but foreign `Origin`.
 */
export const isDashboardOrigin = (
  input: OriginInput,
  options: OriginGuardOptions = {},
): boolean => {
  const headers = headersOf(input);
  if (
    firstHeader(headers["sec-fetch-site"])?.trim().toLowerCase() ===
    "cross-site"
  ) {
    return false;
  }

  const { origin } = headers;
  if (origin === undefined) {
    return true;
  }

  const actual = parseHttpUrl(origin);
  if (actual === undefined) {
    return false;
  }

  return (
    matchesConfiguredOrigin(actual, options) ??
    matchesDashboardHost({ actual, headers, input, options })
  );
};
