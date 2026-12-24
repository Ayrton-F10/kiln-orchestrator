import type {
  BindMountCreateOptions,
  IsolatedCreateOptions,
  SandboxProvider,
} from "../../SandboxProvider.js";
import {
  isNativeSandboxProvider,
  markNativeSandboxProvider,
} from "../../nativeSandboxProvider.js";

/** Model-provider credentials and Cascade control settings. */
export const blockedCascadeEnvNames: readonly string[] = [
  "ANTHROPIC_API_KEY",
  "CASCADE_ADMIN_TOKEN",
  "CEREBRAS_API_KEY",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CODEX_API_KEY",
  "CONFIG__CUSTOM_MODEL_MAX_TOKENS",
  "CONFIG__MODEL",
  "DEEPSEEK_API_KEY",
  "FIREWORKS_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "GROQ_API_KEY",
  "KILN_CASCADE_AGENT_URL",
  "KILN_CASCADE_CONTROL_URL",
  "KILN_CASCADE_PROVISIONING_KEY",
  "LITELLM__EXTRA_HEADERS",
  "MISTRAL_API_KEY",
  "OPENAI_API_BASE",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "OPENAI__API_BASE",
  "OPENAI__KEY",
  "OPENCODE_API_KEY",
  "OPENCODE_CONFIG",
  "OPENCODE_CONFIG_CONTENT",
  "OPENCODE_CONFIG_DIR",
  "OPENCODE_DISABLE_PROJECT_CONFIG",
  "OPENCODE_GO_API_KEY",
  "OPENROUTER_API_KEY",
  "PERPLEXITY_API_KEY",
  "TOGETHER_API_KEY",
  "TOKENHARBOR_API_KEY",
  "XAI_API_KEY",
];

const blockedSandboxEnv = new Set(blockedCascadeEnvNames);

export const withoutProviderCredentials = (
  env: NodeJS.ProcessEnv,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(env).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && !blockedSandboxEnv.has(entry[0]),
    ),
  );

/**
 * Strip direct-provider credentials before a sandbox starts. The sandbox only
 * receives the Cascade run key for its own agent process.
 */
export const filterCascadeSandboxEnv = (
  provider: SandboxProvider,
): SandboxProvider => {
  const native = isNativeSandboxProvider(provider);
  let wrapped: SandboxProvider;
  switch (provider.tag) {
    case "bind-mount": {
      wrapped = {
        ...provider,
        env: withoutProviderCredentials(provider.env),
        create: (options: BindMountCreateOptions) =>
          provider.create({
            ...options,
            env: withoutProviderCredentials(options.env),
          }),
      };
      break;
    }
    case "isolated": {
      wrapped = {
        ...provider,
        env: withoutProviderCredentials(provider.env),
        create: (options: IsolatedCreateOptions) =>
          provider.create({
            ...options,
            env: withoutProviderCredentials(options.env),
          }),
      };
      break;
    }
    case "none": {
      wrapped = {
        ...provider,
        env: withoutProviderCredentials(provider.env),
        create: (options: {
          readonly worktreePath: string;
          readonly env: Record<string, string>;
        }) =>
          provider.create({
            ...options,
            env: withoutProviderCredentials(options.env),
          }),
      };
      break;
    }
  }
  return native ? markNativeSandboxProvider(wrapped) : wrapped;
};
