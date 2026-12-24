import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import type { AgentProvider } from "../../AgentProvider.js";
import {
  CASCADE_PROBE_TTL_SECONDS,
  cascadeError,
  cascadeRoles,
  cascadeSupportError,
  describeCascadeError,
  resolveCascadeHostSettings,
  resolveCascadeRoles,
} from "./config.js";
import type {
  CascadeConfig,
  CascadeError,
  CascadeHostSettings,
  CascadeRole,
  ResolvedCascadeRole,
  ResolvedCascadeRoles,
} from "./config.js";
import { cascadeHttpRequest } from "./http.js";
import type { CascadeHttpResponse } from "./http.js";
import { cascadeOpenCodeProvider } from "./opencode.js";
import {
  agentListenerFailure,
  controlFailure,
  isRecord,
  parseJsonBody,
} from "./response.js";
import type { CascadeInvocation, MintedRunKey } from "./run-key.js";

const CONTROL_UNREACHABLE =
  "Cannot reach the Cascade control listener. Check that Cascade runs and KILN_CASCADE_CONTROL_URL is correct.";
const AGENT_UNREACHABLE =
  "Cannot reach the Cascade agent listener. Check that Cascade runs and KILN_CASCADE_AGENT_URL is correct.";

const isSuccess = (response: CascadeHttpResponse): boolean =>
  response.status >= 200 && response.status < 300;

const mintedKeyFrom = (
  response: CascadeHttpResponse,
  role: ResolvedCascadeRole,
  invocation: CascadeInvocation,
): Effect.Effect<MintedRunKey, CascadeError> => {
  if (!isSuccess(response)) {
    return Effect.fail(
      controlFailure({
        status: response.status,
        body: response.body,
        action: "mint",
        role: invocation.role,
        profile: role.profile,
      }),
    );
  }
  const parsed = parseJsonBody(response.body);
  const record = isRecord(parsed) ? parsed : undefined;
  const id = record?.id;
  const secret = record?.secret;
  if (
    typeof id !== "string" ||
    id === "" ||
    typeof secret !== "string" ||
    secret === ""
  ) {
    return Effect.fail(
      cascadeError(
        "request",
        "Cascade returned an invalid run-key response. It must include an id and a secret.",
      ),
    );
  }
  return Effect.succeed({
    id,
    secret,
    profile:
      typeof record?.profile === "string" ? record.profile : role.profile,
    sessionId:
      typeof record?.session_id === "string"
        ? record.session_id
        : invocation.sessionId,
    ...(typeof record?.expires_at === "string"
      ? { expiresAt: record.expires_at }
      : {}),
  });
};

/** Host-side Cascade control client. The provisioning key never leaves the host. */
export class CascadeGateway {
  readonly host: CascadeHostSettings;
  readonly roles: ResolvedCascadeRoles;

  constructor(host: CascadeHostSettings, roles: ResolvedCascadeRoles) {
    this.host = host;
    this.roles = roles;
  }

  roleConfig(role: CascadeRole): ResolvedCascadeRole {
    return this.roles[role];
  }

  private mintTtl(invocation: CascadeInvocation): number {
    const configured = this.roles[invocation.role].ttlSeconds;
    const requested = invocation.ttlSeconds ?? configured;
    return Math.max(1, Math.min(requested, configured));
  }

  /** Mint a run key for one invocation. */
  mint(
    invocation: CascadeInvocation,
  ): Effect.Effect<MintedRunKey, CascadeError> {
    const role = this.roles[invocation.role];
    const body = JSON.stringify({
      profile: role.profile,
      session_id: invocation.sessionId,
      ttl_seconds: this.mintTtl(invocation),
      limits: { ...role.limits },
      label: invocation.label,
    });
    return cascadeHttpRequest({
      url: `${this.host.controlUrl}/gateway/run-keys`,
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.host.provisioningKey}`,
        "Content-Type": "application/json",
      },
      body,
      unreachableMessage: CONTROL_UNREACHABLE,
    }).pipe(
      Effect.flatMap((response) => mintedKeyFrom(response, role, invocation)),
    );
  }

  /** Revoke a run key. A missing key is already revoked. */
  revoke(id: string): Effect.Effect<void, CascadeError> {
    return cascadeHttpRequest({
      url: `${this.host.controlUrl}/gateway/run-keys/${encodeURIComponent(id)}/revoke`,
      method: "POST",
      headers: { Authorization: `Bearer ${this.host.provisioningKey}` },
      unreachableMessage: CONTROL_UNREACHABLE,
    }).pipe(
      Effect.flatMap((response) => {
        if (response.status === 404 || isSuccess(response)) {
          return Effect.void;
        }
        return Effect.fail(
          controlFailure({
            status: response.status,
            body: response.body,
            action: "revoke",
          }),
        );
      }),
    );
  }

  /** Read `/v1/models` from the agent listener with a run key. */
  checkAgentListener(runKey: MintedRunKey): Effect.Effect<void, CascadeError> {
    return cascadeHttpRequest({
      url: `${this.host.agentUrl}/models`,
      method: "GET",
      headers: { Authorization: `Bearer ${runKey.secret}` },
      unreachableMessage: AGENT_UNREACHABLE,
    }).pipe(
      Effect.flatMap((response) =>
        isSuccess(response)
          ? Effect.void
          : Effect.fail(
              agentListenerFailure({
                status: response.status,
                body: response.body,
              }),
            ),
      ),
    );
  }

  private probeRole(
    role: CascadeRole,
    checkListener: boolean,
  ): Effect.Effect<void, CascadeError> {
    return this.mint({
      role,
      sessionId: `kiln:probe:${role}:${randomUUID()}`,
      label: checkListener ? `kiln:preflight:${role}` : `kiln:control:${role}`,
      ttlSeconds: CASCADE_PROBE_TTL_SECONDS,
    }).pipe(
      Effect.flatMap((runKey) => {
        const check = checkListener
          ? this.checkAgentListener(runKey)
          : Effect.void;
        return check.pipe(
          Effect.matchEffect({
            onFailure: (error) =>
              this.revoke(runKey.id).pipe(
                Effect.catchAll((revokeError) =>
                  Effect.logWarning(
                    `Cascade probe key ${runKey.id} was not revoked: ${describeCascadeError(revokeError)}`,
                  ),
                ),
                Effect.andThen(Effect.fail(error)),
              ),
            onSuccess: () => this.revoke(runKey.id),
          }),
        );
      }),
    );
  }

  /** Check that the provisioning key can mint and revoke every role key. */
  probeControl(
    roles: readonly CascadeRole[] = cascadeRoles,
  ): Effect.Effect<void, CascadeError> {
    return Effect.forEach(roles, (role) => this.probeRole(role, false), {
      concurrency: 1,
    }).pipe(Effect.asVoid);
  }

  /** Check every role's profile and the agent listener before a run starts. */
  preflight(): Effect.Effect<void, CascadeError> {
    return Effect.forEach(cascadeRoles, (role) => this.probeRole(role, true), {
      concurrency: 1,
    }).pipe(Effect.asVoid);
  }

  /** Build an OpenCode provider pinned to this role and run key. */
  openCodeProvider(
    agentName: string,
    role: CascadeRole,
    runKey: MintedRunKey,
  ): AgentProvider {
    const config = this.roles[role];
    if (agentName === "opencode") {
      return cascadeOpenCodeProvider({
        agentName,
        role,
        profile: config.profile,
        capabilities: config.capabilities,
        agentUrl: this.host.agentUrl,
        runKey: runKey.secret,
      });
    }
    throw cascadeError(
      "unsupported-agent",
      `Cascade gateway mode currently supports only the opencode agent. Configured agent: ${agentName}.`,
    );
  }

  /** Environment overrides that point PR-Agent at the Cascade agent listener. */
  prAgentEnv(role: CascadeRole, runKey: MintedRunKey): Record<string, string> {
    const config = this.roles[role];
    return {
      OPENAI__KEY: runKey.secret,
      OPENAI_API_KEY: runKey.secret,
      OPENAI__API_BASE: this.host.agentUrl,
      OPENAI_BASE_URL: this.host.agentUrl,
      OPENAI_API_BASE: this.host.agentUrl,
      CONFIG__MODEL: `openai/${config.profile}`,
      CONFIG__CUSTOM_MODEL_MAX_TOKENS: String(
        config.capabilities.maxOutputTokens,
      ),
    };
  }
}

/** Build the gateway from project config and host settings. */
export const createCascadeGateway = (params: {
  readonly config: CascadeConfig;
  readonly agent: string;
  readonly sandbox: string;
  readonly env?: NodeJS.ProcessEnv;
}): CascadeGateway => {
  const support = cascadeSupportError({
    agent: params.agent,
    sandbox: params.sandbox,
  });
  if (support !== undefined) {
    const code =
      params.agent === "opencode" ? "unsupported-sandbox" : "unsupported-agent";
    throw cascadeError(code, support);
  }
  return new CascadeGateway(
    resolveCascadeHostSettings(params.env),
    resolveCascadeRoles(params.config),
  );
};
