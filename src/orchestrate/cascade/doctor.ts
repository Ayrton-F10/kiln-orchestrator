import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { shellEscape } from "../../kiln/shellEscape.js";
import type { DoctorCheck } from "../../doctorReport.js";
import {
  CASCADE_PROBE_TTL_SECONDS,
  CascadeError,
  createCascadeGateway,
  describeCascadeError,
  parseCascadeProjectConfig,
  withCascadeRunKey,
} from "./index.js";
import type { CascadeGateway } from "./index.js";

export interface CascadeDoctorState {
  readonly enabled: boolean;
  readonly gateway?: CascadeGateway;
  readonly error?: string;
}

export interface DoctorExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

/** Read the project's cascade block and validate host settings without network calls. */
export const resolveCascadeDoctorState = (params: {
  readonly projectConfig: Readonly<Record<string, unknown>> | undefined;
  readonly agent: string;
  readonly sandbox: string;
  readonly env?: NodeJS.ProcessEnv;
}): CascadeDoctorState => {
  const raw = params.projectConfig?.["cascade"];
  if (raw === undefined) {
    return { enabled: false };
  }
  const parsed = parseCascadeProjectConfig(raw);
  if ("error" in parsed) {
    return { enabled: true, error: parsed.error };
  }
  try {
    return {
      enabled: true,
      gateway: createCascadeGateway({
        config: parsed.config,
        agent: params.agent,
        sandbox: params.sandbox,
        ...(params.env === undefined ? {} : { env: params.env }),
      }),
    };
  } catch (error) {
    return { enabled: true, error: describeCascadeError(error) };
  }
};

const hintFor = (error: unknown): string => {
  if (!(error instanceof CascadeError)) {
    return "Check the Cascade gateway configuration.";
  }
  switch (error.code) {
    case "config": {
      return "Set KILN_CASCADE_CONTROL_URL, KILN_CASCADE_AGENT_URL, and KILN_CASCADE_PROVISIONING_KEY in the host environment.";
    }
    case "network": {
      return "Start Cascade and check the host URL settings.";
    }
    case "auth": {
      return "Check KILN_CASCADE_PROVISIONING_KEY and that it belongs to the control listener.";
    }
    case "inactive-parent": {
      return "Use an active Cascade provisioning key or restart Cascade with a new key.";
    }
    case "capability":
    case "scope": {
      return "Check the Cascade provisioning key capabilities, scope, and role profiles.";
    }
    case "profile":
    case "agent-profile": {
      return "Check the Cascade role profile names and that each profile exists on the listeners.";
    }
    case "ttl": {
      return "Lower ttlSeconds for the Cascade role.";
    }
    case "limits":
    case "active-child": {
      return "Check the Cascade role limits and revoke unused run keys.";
    }
    case "rate-limit": {
      return "Wait for the Cascade rate limit to clear, then retry.";
    }
    case "storage": {
      return "Check the Cascade storage backend and logs.";
    }
    case "unsupported-agent":
    case "unsupported-sandbox": {
      return "Use the opencode agent and a native sandbox (bwrap, seatbelt, or no-sandbox) for gateway mode.";
    }
    case "request":
    case "preflight": {
      return "Check the Cascade control listener and the gateway configuration.";
    }
  }
};

const hostCheck = (gateway: CascadeGateway): Effect.Effect<DoctorCheck[]> =>
  gateway.probeControl().pipe(
    Effect.map((): DoctorCheck[] => [
      {
        title: "Cascade gateway",
        status: "ok",
        detail:
          "The host provisioning key minted and revoked a test key for every role.",
      },
    ]),
    Effect.catchAll((error) =>
      Effect.succeed<DoctorCheck[]>([
        {
          title: "Cascade gateway",
          status: "fail",
          detail: describeCascadeError(error),
          hint: hintFor(error),
        },
      ]),
    ),
  );

/** Check that the provisioning key can mint and revoke run keys for every role. */
export const cascadeHostCheck = (
  state: CascadeDoctorState | undefined,
): Effect.Effect<DoctorCheck[]> => {
  if (state === undefined || !state.enabled) {
    return Effect.succeed([]);
  }
  if (state.gateway === undefined) {
    return Effect.succeed([
      {
        title: "Cascade gateway",
        status: "fail",
        detail: state.error ?? "The Cascade gateway configuration is invalid.",
        hint: "Fix the cascade block in .sandcastle/config.json and the host KILN_CASCADE_* settings.",
      },
    ]);
  }
  return hostCheck(state.gateway);
};

const probeCommand = (agentUrl: string, secret: string): string => {
  const url = `${agentUrl}/models`;
  const script = `fetch(${JSON.stringify(url)},{headers:{Authorization:"Bearer "+process.env.KILN_CASCADE_RUN_KEY}}).then(async r=>{if(!r.ok){console.error("HTTP "+r.status);process.exit(1)};await r.text()}).catch(e=>{console.error(e.message);process.exit(1)})`;
  return `KILN_CASCADE_RUN_KEY=${shellEscape(secret)} node -e ${shellEscape(script)}`;
};

/** Check that the selected sandbox can reach the agent listener with a run key. */
export const cascadeSandboxCheck = (
  state: CascadeDoctorState | undefined,
  exec: (command: string) => Effect.Effect<DoctorExecResult>,
): Effect.Effect<DoctorCheck[]> => {
  if (state === undefined || !state.enabled || state.gateway === undefined) {
    return Effect.succeed([]);
  }
  const { gateway } = state;
  const { agentUrl } = gateway.host;
  const title = "Cascade agent listener in the sandbox";
  return withCascadeRunKey(
    gateway,
    {
      role: "implement",
      sessionId: `kiln:doctor:${randomUUID()}`,
      label: "kiln:doctor",
      ttlSeconds: CASCADE_PROBE_TTL_SECONDS,
    },
    (runKey) =>
      exec(probeCommand(agentUrl, runKey.secret)).pipe(
        Effect.map((result): DoctorCheck[] => [
          result.exitCode === 0
            ? {
                title,
                status: "ok",
                detail:
                  "A test run key reached /v1/models from inside the sandbox.",
              }
            : {
                title,
                status: "fail",
                detail: `The sandbox could not reach the Cascade agent listener (exit ${result.exitCode}).`,
                hint: "Check KILN_CASCADE_AGENT_URL and that the sandbox can reach the listener.",
              },
        ]),
      ),
  ).pipe(
    Effect.catchAll((error) =>
      Effect.succeed<DoctorCheck[]>([
        {
          title,
          status: "fail",
          detail: describeCascadeError(error),
          hint: hintFor(error),
        },
      ]),
    ),
  );
};
