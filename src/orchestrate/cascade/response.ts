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

const isQuotaCode = (code: string | undefined): boolean =>
  code !== undefined &&
  /(?:quota|limit|budget|exhaust|active[_ -]?child|too[_ -]?many)/iu.test(code);

const isScopeCode = (code: string | undefined): boolean =>
  code !== undefined &&
  /(?:scope|permission|forbidden|ttl|profile_not_allowed|provider_not_allowed)/iu.test(
    code,
  );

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

/** Map a failed control-listener response to a distinct Cascade error. */
export const controlFailure = (params: {
  readonly status: number;
  readonly body: string;
  readonly action: "mint" | "revoke";
  readonly role?: CascadeRole;
  readonly profile?: string;
}): CascadeError => {
  const details = cascadeErrorDetails(params.body);
  if (params.status === 401) {
    return cascadeError(
      "auth",
      "Cascade rejected the host provisioning key. Check KILN_CASCADE_PROVISIONING_KEY and the Cascade control listener.",
    );
  }
  if (params.status === 403 || isScopeCode(details.code)) {
    return cascadeError(
      "scope",
      `Cascade rejected the run-key ${params.action} scope or limits${roleText(params.role)}. Check the role mapping and provisioning key permissions.`,
    );
  }
  if (params.action === "mint" && params.status === 404) {
    return cascadeError(
      "profile",
      `Cascade did not find profile${profileText(params.role, params.profile)}. Check the Cascade profile name.`,
    );
  }
  if (
    params.status === 429 ||
    params.status === 409 ||
    isQuotaCode(details.code)
  ) {
    return cascadeError(
      "quota",
      `Cascade refused the run-key ${params.action}${roleText(params.role)}: quota or active-child limit reached.`,
    );
  }
  const suffix = details.code === undefined ? "" : ` (${details.code})`;
  return cascadeError(
    "request",
    `Cascade rejected the run-key ${params.action} with HTTP ${params.status}${suffix}.`,
  );
};

/** Map a failed agent-listener response to a distinct Cascade error. */
export const agentListenerFailure = (status: number): CascadeError => {
  if (status === 401) {
    return cascadeError(
      "auth",
      "Cascade's agent listener rejected a minted run key. Check that the agent and control listeners belong to the same Cascade instance.",
    );
  }
  if (status === 403) {
    return cascadeError(
      "scope",
      "Cascade's agent listener refused the run key's profile scope.",
    );
  }
  return cascadeError(
    "request",
    `Cascade's agent listener returned HTTP ${status} for /v1/models.`,
  );
};
