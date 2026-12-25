import { Data } from "effect";
import { z } from "zod";

/** The workflow roles that can select a Cascade profile. */
export const cascadeRoles = [
  "plan",
  "implement",
  "review",
  "fix",
  "supervisor",
] as const;

export type CascadeRole = (typeof cascadeRoles)[number];

export interface CascadeLimits {
  readonly rpm: number;
  readonly tpm: number;
  readonly daily: number;
}

/** Limits on one run key. The parent provisioning key clamps these values. */
export const cascadeLimitsSchema = z.object({
  rpm: z.number().int().nonnegative(),
  tpm: z.number().int().nonnegative(),
  daily: z.number().int().nonnegative(),
});

export interface CascadeCapabilities {
  readonly contextWindow: number;
  readonly maxOutputTokens: number;
  readonly tools: boolean;
  readonly vision: boolean;
}

/** Model capabilities OpenCode needs for a Cascade profile. */
export const cascadeCapabilitiesSchema = z.object({
  contextWindow: z.number().int().positive(),
  maxOutputTokens: z.number().int().positive(),
  tools: z.boolean(),
  vision: z.boolean(),
});

export interface CascadeRoleConfig {
  readonly profile: string;
  readonly capabilities: CascadeCapabilities;
  readonly ttlSeconds?: number;
  readonly limits?: CascadeLimits;
}

/** One role's profile and model metadata. */
export const cascadeRoleSchema = z.object({
  profile: z
    .string()
    .min(1)
    .max(128)
    .regex(
      /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u,
      "Profile names must contain only letters, digits, dots, underscores, colons, and hyphens.",
    ),
  capabilities: cascadeCapabilitiesSchema,
  ttlSeconds: z.number().int().positive().max(86_400).optional(),
  limits: cascadeLimitsSchema.optional(),
});

export interface CascadeConfig {
  readonly roles: Record<CascadeRole, CascadeRoleConfig>;
}

/** The complete Cascade route map a project declares. */
export const cascadeProjectConfigSchema = z.object({
  roles: z.object({
    plan: cascadeRoleSchema,
    implement: cascadeRoleSchema,
    review: cascadeRoleSchema,
    fix: cascadeRoleSchema,
    supervisor: cascadeRoleSchema,
  }),
});

export interface ResolvedCascadeRole {
  readonly profile: string;
  readonly capabilities: CascadeCapabilities;
  readonly ttlSeconds: number;
  readonly limits: CascadeLimits;
}

export type ResolvedCascadeRoles = Record<CascadeRole, ResolvedCascadeRole>;

/** Host deployment settings. These never come from the project config. */
export interface CascadeHostSettings {
  readonly controlUrl: string;
  readonly agentUrl: string;
  readonly provisioningKey: string;
}

/** Default lifetime for one run key, in seconds. */
export const DEFAULT_CASCADE_TTL_SECONDS = 1800;

/** Default run-key limits when a role does not set limits. */
export const DEFAULT_CASCADE_LIMITS: CascadeLimits = {
  rpm: 60,
  tpm: 120_000,
  daily: 5_000_000,
};

/** A short TTL for preflight and doctor probes. */
export const CASCADE_PROBE_TTL_SECONDS = 30;

export type CascadeErrorCode =
  | "config"
  | "network"
  | "auth"
  | "inactive-parent"
  | "capability"
  | "scope"
  | "profile"
  | "agent-profile"
  | "ttl"
  | "limits"
  | "active-child"
  | "rate-limit"
  | "storage"
  | "request"
  | "unsupported-agent"
  | "unsupported-sandbox"
  | "preflight";

/** A Cascade failure with a stable class for the caller. */
export class CascadeError extends Data.TaggedError("CascadeError")<{
  readonly code: CascadeErrorCode;
  readonly message: string;
}> {}

/** Build a Cascade error with its class code. */
export const cascadeError = (
  code: CascadeErrorCode,
  message: string,
): CascadeError => new CascadeError({ code, message });

export const describeCascadeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const isLoopbackHost = (hostname: string): boolean => {
  const host = hostname.toLowerCase();
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]" ||
    host.startsWith("127.")
  );
};

const parseCascadeUrl = (
  name: "KILN_CASCADE_CONTROL_URL" | "KILN_CASCADE_AGENT_URL",
  value: string | undefined,
  options: {
    readonly requireLoopbackHttp: boolean;
    readonly requireV1Path: boolean;
  },
): string => {
  if (value === undefined || value.trim() === "") {
    throw cascadeError(
      "config",
      `Cascade gateway mode needs ${name} in the host environment.`,
    );
  }
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw cascadeError("config", `${name} must be a valid HTTP or HTTPS URL.`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw cascadeError("config", `${name} must use HTTP or HTTPS.`);
  }
  if (url.username !== "" || url.password !== "") {
    throw cascadeError(
      "config",
      `${name} must not contain a user name or password.`,
    );
  }
  if (
    url.protocol === "http:" &&
    options.requireLoopbackHttp &&
    !isLoopbackHost(url.hostname)
  ) {
    throw cascadeError(
      "config",
      `${name} must use HTTPS unless it points to the local host.`,
    );
  }
  if (options.requireV1Path) {
    const pathname = url.pathname.replace(/\/+$/u, "");
    if (pathname !== "/v1" && !pathname.endsWith("/v1")) {
      throw cascadeError(
        "config",
        `${name} must include the /v1 path, for example http://127.0.0.1:8081/v1.`,
      );
    }
  }
  return url.toString().replace(/\/+$/u, "");
};

/**
 * Read the three host-only Cascade settings from the host process.
 *
 * The project's `.sandcastle/.env` is never consulted here. It feeds sandbox
 * environment variables and must not carry the provisioning key.
 */
export const resolveCascadeHostSettings = (
  env: NodeJS.ProcessEnv = process.env,
): CascadeHostSettings => {
  const provisioningKey = env.KILN_CASCADE_PROVISIONING_KEY?.trim() ?? "";
  if (provisioningKey === "") {
    throw cascadeError(
      "config",
      "Cascade gateway mode needs KILN_CASCADE_PROVISIONING_KEY in the host environment.",
    );
  }
  return {
    controlUrl: parseCascadeUrl(
      "KILN_CASCADE_CONTROL_URL",
      env.KILN_CASCADE_CONTROL_URL,
      { requireLoopbackHttp: true, requireV1Path: false },
    ),
    agentUrl: parseCascadeUrl(
      "KILN_CASCADE_AGENT_URL",
      env.KILN_CASCADE_AGENT_URL,
      { requireLoopbackHttp: true, requireV1Path: true },
    ),
    provisioningKey,
  };
};

/**
 * Resolve one role's defaults. The role name is part of the resolved map, so
 * there is no string-indexed object cast.
 */
export const resolveCascadeRole = (
  config: CascadeConfig,
  role: CascadeRole,
): ResolvedCascadeRole => {
  const value = config.roles[role];
  return {
    profile: value.profile,
    capabilities: value.capabilities,
    ttlSeconds: value.ttlSeconds ?? DEFAULT_CASCADE_TTL_SECONDS,
    limits: value.limits ?? DEFAULT_CASCADE_LIMITS,
  };
};

export const resolveCascadeRoles = (
  config: CascadeConfig,
): ResolvedCascadeRoles => ({
  plan: resolveCascadeRole(config, "plan"),
  implement: resolveCascadeRole(config, "implement"),
  review: resolveCascadeRole(config, "review"),
  fix: resolveCascadeRole(config, "fix"),
  supervisor: resolveCascadeRole(config, "supervisor"),
});

export const nativeCascadeSandboxes = new Set([
  "bwrap",
  "seatbelt",
  "no-sandbox",
]);

/** Return a message when the agent or sandbox cannot use gateway mode. */
export const cascadeSupportError = (params: {
  readonly agent: string;
  readonly sandbox: string;
}): string | undefined => {
  if (params.agent !== "opencode") {
    return `Cascade gateway mode currently supports only the opencode agent. Configured agent: ${params.agent}.`;
  }
  if (!nativeCascadeSandboxes.has(params.sandbox)) {
    return `Cascade gateway mode currently supports only native sandboxes (bwrap, seatbelt, no-sandbox). Configured sandbox: ${params.sandbox}.`;
  }
  return undefined;
};

/** Parse the project's `cascade` block, or report its validation error. */
export const parseCascadeProjectConfig = (
  value: unknown,
): { readonly config: CascadeConfig } | { readonly error: string } => {
  const parsed = cascadeProjectConfigSchema.safeParse(value);
  if (parsed.success) {
    return { config: parsed.data };
  }
  const [issue] = parsed.error.issues;
  const path = issue?.path.join(".") ?? "cascade";
  return {
    error: `Invalid Cascade gateway config at ${path}: ${issue?.message ?? "invalid value"}`,
  };
};
