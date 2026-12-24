import type { AgentProvider } from "../../AgentProvider.js";
import { shellEscape } from "../../AgentProvider.js";
import { makeAgentProvider } from "../providers.js";
import type { CascadeCapabilities, CascadeRole } from "./config.js";
import { blockedCascadeEnvNames } from "./sandbox.js";

/** The variable the generated OpenCode config reads its run key from. */
export const CASCADE_RUN_KEY_ENV = "KILN_CASCADE_RUN_KEY";

/** The provider name in the generated OpenCode config. */
export const CASCADE_OPENCODE_PROVIDER = "cascade";

/** The OpenCode config a sandboxed run reads. It contains no secret. */
export const buildCascadeOpenCodeConfig = (params: {
  readonly profile: string;
  readonly capabilities: CascadeCapabilities;
  readonly agentUrl: string;
}): Record<string, unknown> => ({
  $schema: "https://opencode.ai/config.json",
  provider: {
    [CASCADE_OPENCODE_PROVIDER]: {
      npm: "@ai-sdk/openai-compatible",
      name: "Cascade",
      options: {
        baseURL: params.agentUrl,
        apiKey: `{env:${CASCADE_RUN_KEY_ENV}}`,
      },
      models: {
        [params.profile]: {
          name: params.profile,
          limit: {
            context: params.capabilities.contextWindow,
            output: params.capabilities.maxOutputTokens,
          },
          tool_call: params.capabilities.tools,
          attachment: params.capabilities.vision,
        },
      },
    },
  },
});

/**
 * Wrap the base OpenCode provider so each invocation gets its own config,
 * model, and run key.
 *
 * The key is exported into the agent process only. The config file holds an
 * environment reference and is removed when the command exits.
 */
export const cascadeOpenCodeProvider = (params: {
  readonly agentName: string;
  readonly role: CascadeRole;
  readonly profile: string;
  readonly capabilities: CascadeCapabilities;
  readonly agentUrl: string;
  readonly runKey: string;
}): AgentProvider => {
  const base = makeAgentProvider(
    params.agentName,
    `${CASCADE_OPENCODE_PROVIDER}/${params.profile}`,
  );
  const config = buildCascadeOpenCodeConfig({
    profile: params.profile,
    capabilities: params.capabilities,
    agentUrl: params.agentUrl,
  });
  const configJson = JSON.stringify(config);
  return {
    ...base,
    buildPrintCommand: (options) => {
      const print = base.buildPrintCommand(options);
      const script = [
        "d=$(mktemp -d) || exit 1",
        "trap 'rm -rf \"$d\"' EXIT",
        `unset ${blockedCascadeEnvNames.join(" ")}`,
        `printf '%s' ${shellEscape(configJson)} > "$d/opencode.json" || exit 1`,
        `OPENCODE_CONFIG_DIR="$d"`,
        `OPENCODE_CONFIG="$d/opencode.json"`,
        "OPENCODE_DISABLE_PROJECT_CONFIG=1",
        `${CASCADE_RUN_KEY_ENV}=${shellEscape(params.runKey)}`,
        `export OPENCODE_CONFIG_DIR OPENCODE_CONFIG OPENCODE_DISABLE_PROJECT_CONFIG ${CASCADE_RUN_KEY_ENV}`,
        print.command,
      ].join("\n");
      return {
        ...print,
        command: `sh -c ${shellEscape(script)}`,
      };
    },
  };
};
