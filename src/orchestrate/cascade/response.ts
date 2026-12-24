import { cascadeError } from "./config.js";
import type { CascadeError, CascadeRole } from "./config.js";

export interface CascadeErrorDetails {
  readonly code?: string;
  readonly message?: string;
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const parseJsonBody = (body: string): unknown => {
  if (body.trim() === "") {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(body);
    return parsed;
  } catch {
    return undefined;
  }
};

/** The error code and message in a Cascade response body. */
export const cascadeErrorDetails = (body: string): CascadeErrorDetails => {
  const parsed = parseJsonBody(body);
  if (!isRecord(parsed)) {
    return {};
  }
  const { code: rootCode, error: childError, message: rootMessage } = parsed;
  const error = isRecord(childError) ? childError : undefined;
  const childCode = error?.code;
  let code: string | undefined;
  if (typeof childCode === "string") {
    code = childCode;
  } else if (typeof rootCode === "string") {
    code = rootCode;
  }
  const childMessage = error?.message;
  let message: string | undefined;
  if (typeof childMessage === "string") {
    message = childMessage;
  } else if (typeof rootMessage === "string") {
    message = rootMessage;
  }
  return {
    ...(code === undefined ? {} : { code }),
    ...(message === undefined ? {} : { message }),
  };
};

const roleText = (role: CascadeRole | undefined): string =>
  role === undefined ? "" : ` for role ${role}`;

const profileText = (
  role: CascadeRole | undefined,
  profile: string | undefined,
): string => {
  if (profile === undefined) {
    return "";
  }
  return ` ${profile}${roleText(role)}`;
};

interface ControlFailureParams {
  readonly status: number;
  readonly body: string;
  readonly action: "mint" | "revoke";
  readonly role?: CascadeRole;
  readonly profile?: string;
}

const authCodeFailure = (
  params: ControlFailureParams,
  code: string | undefined,
): CascadeError | undefined => {
  const { status, action, role, profile } = params;
  const inRole = roleText(role);
  if (code === "unauthorized") {
    if (status === 401) {
      return cascadeError(
        "auth",
        "Cascade rejected the host provisioning key. Check KILN_CASCADE_PROVISIONING_KEY and the Cascade control listener.",
      );
    }
    return cascadeError(
      "capability",
      `Cascade refused the run-key ${action}${inRole} because the provisioning key lacks the required capability. Check the provisioning key capabilities.`,
    );
  }
  if (code === "inactive_parent") {
    return cascadeError(
      "inactive-parent",
      `Cascade refused the run-key ${action} because the provisioning key is revoked or expired. Check KILN_CASCADE_PROVISIONING_KEY and Cascade key state.`,
    );
  }
  if (code === "invalid_scope") {
    return cascadeError(
      "scope",
      `Cascade refused the run-key ${action}: profile${profileText(role, profile)} is outside the provisioning key scope. Check the role profile and the provisioning key scope.`,
    );
  }
  return undefined;
};

const limitCodeFailure = (
  params: ControlFailureParams,
  code: string | undefined,
): CascadeError | undefined => {
  const { action, role, profile } = params;
  const inRole = roleText(role);
  if (code === "ttl_exceeded") {
    return cascadeError(
      "ttl",
      `Cascade refused the run-key ${action}${inRole} because the requested TTL exceeds Cascade's limit. Lower ttlSeconds for the role.`,
    );
  }
  if (code === "limits_exceeded") {
    return cascadeError(
      "limits",
      `Cascade refused the run-key ${action}${inRole} because the requested limits exceed Cascade's ceilings. Lower the limits for the role.`,
    );
  }
  if (code === "too_many_active_children") {
    return cascadeError(
      "active-child",
      `Cascade refused the run-key ${action}${inRole} because the provisioning key already has the maximum number of active run keys. Revoke unused run keys or wait for them to expire.`,
    );
  }
  if (code === "rate_limited") {
    return cascadeError(
      "rate-limit",
      `Cascade rate-limited the run-key ${action}${inRole}. Wait, then retry or lower the request rate.`,
    );
  }
  if (code === "storage_error") {
    return cascadeError(
      "storage",
      `Cascade could not access run-key storage during the run-key ${action}. Check the Cascade storage backend and logs.`,
    );
  }
  if (code === "invalid_request") {
    return cascadeError(
      "request",
      `Cascade rejected the run-key ${action} because the request is invalid. Check the role profile, ttlSeconds, and limits.`,
    );
  }
  if (code === "profile_not_found" && action === "mint") {
    return cascadeError(
      "profile",
      `Cascade did not find profile${profileText(role, profile)}. Check the Cascade profile name.`,
    );
  }
  return undefined;
};

/** Map a failed control-listener response to a distinct Cascade error. */
export const controlFailure = (params: ControlFailureParams): CascadeError => {
  const details = cascadeErrorDetails(params.body);
  const mapped =
    authCodeFailure(params, details.code) ??
    limitCodeFailure(params, details.code);
  if (mapped !== undefined) {
    return mapped;
  }
  if (params.status === 401) {
    return cascadeError(
      "auth",
      "Cascade rejected the host provisioning key. Check KILN_CASCADE_PROVISIONING_KEY and the Cascade control listener.",
    );
  }
  if (params.action === "mint" && params.status === 404) {
    return cascadeError(
      "profile",
      `Cascade did not find profile${profileText(params.role, params.profile)}. Check the Cascade profile name.`,
    );
  }
  const suffix = details.code === undefined ? "" : ` (${details.code})`;
  return cascadeError(
    "request",
    `Cascade rejected the run-key ${params.action} with HTTP ${params.status}${suffix}.`,
  );
};

/** Map a failed agent-listener response to a distinct Cascade error. */
export const agentListenerFailure = (params: {
  readonly status: number;
  readonly body: string;
}): CascadeError => {
  const { status, body } = params;
  const details = cascadeErrorDetails(body);
  if (status === 401) {
    return cascadeError(
      "auth",
      "Cascade's agent listener rejected a minted run key. Check that the agent and control listeners belong to the same Cascade instance.",
    );
  }
  if (status === 403 || details.code === "unauthorized_scope") {
    return cascadeError(
      "scope",
      "Cascade's agent listener refused the run key because it lacks the inference capability.",
    );
  }
  if (status === 404 && details.code === "profile_not_found") {
    return cascadeError(
      "agent-profile",
      "Cascade's agent listener did not find the run key's pinned profile. Check that the profile exists on the agent listener.",
    );
  }
  if (status === 429 || details.code === "rate_limit_exceeded") {
    return cascadeError(
      "rate-limit",
      "Cascade's agent listener rate-limited requests for the run key. Wait, then retry.",
    );
  }
  const suffix = details.code === undefined ? "" : ` (${details.code})`;
  return cascadeError(
    "request",
    `Cascade's agent listener returned HTTP ${status} for /v1/models${suffix}.`,
  );
};
