/**
 * Host-side environment for PR-Agent.
 *
 * PR-Agent is a host-level tool, so its credentials may live with the project's
 * `.sandcastle/.env` or with the dashboard's own. Repository `.pr_agent.toml`
 * files are never loaded: plain-diff mode reads no repository settings, and
 * configuration comes only from the host-owned file written here.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** The binary used for reviews and the preflight. Override with `PR_AGENT_BIN`. */
export const prAgentBinary = (): string => {
  const { PR_AGENT_BIN } = process.env;
  const configured = PR_AGENT_BIN?.trim();
  return configured !== undefined && configured.length > 0
    ? configured
    : "pr-agent";
};

/**
 * Host-owned PR-Agent config. `use_repo_settings_file=false` is belt and
 * braces: plain-diff mode already ignores repository settings.
 */
const HOST_CONFIG = `[config]
use_repo_settings_file = false
use_global_settings_file = false
verbosity_level = 0

[pr_reviewer]
require_score_review = true
require_risk_assessment = true
require_priority_files = true
require_security_review = true
require_tests_review = true
`;

/** The OpenAI-compatible gateway host: PR-Agent talks OpenAI, OpenCode serves it. */
const GO_BASE = "https://opencode.ai/inference/go/openai/v1";
const DEFAULT_GO_MODEL = "openai/deepseek-v4.1-flash";
const DEFAULT_MAX_TOKENS = "1000000";

const hostConfigPath = (): string =>
  join(tmpdir(), "sandcastle-pr-agent", "host-config.toml");

/** Write the host-owned config and return its path. */
export const ensureHostConfig = (): Promise<string> => {
  const path = hostConfigPath();
  return mkdir(dirname(path), { recursive: true })
    .then(() => writeFile(path, HOST_CONFIG, "utf8"))
    .then(() => path);
};

const ESCAPES: Record<string, string> = {
  n: "\n",
  r: "\r",
  t: "\t",
  "\\": "\\",
};

/** Strips matching quotes; double-quoted values also expand \n, \r, \t, \\. */
const unquote = (value: string): string => {
  const isDoubleQuoted =
    value.length >= 2 && value.startsWith('"') && value.at(-1) === '"';
  const isSingleQuoted =
    value.length >= 2 && value.startsWith("'") && value.at(-1) === "'";
  if (isSingleQuoted) {
    return value.slice(1, -1);
  }
  if (!isDoubleQuoted) {
    return value;
  }
  return value
    .slice(1, -1)
    .replaceAll(/\\(?<escape>[nrt\\])/gu, (_, ch: string) => ESCAPES[ch] ?? ch);
};

/** One `KEY=value` line as a pair, or undefined for blanks and comments. */
const parseEnvLine = (line: string): readonly [string, string] | undefined => {
  const trimmed = line.trim();
  if (trimmed.length === 0 || trimmed.startsWith("#")) {
    return undefined;
  }
  const equals = trimmed.indexOf("=");
  if (equals === -1) {
    return undefined;
  }
  const key = trimmed.slice(0, equals).trim();
  return [key, unquote(trimmed.slice(equals + 1).trim())];
};

const parseEnvFile = (content: string): Record<string, string> =>
  Object.fromEntries(
    content
      .split("\n")
      .map((line) => parseEnvLine(line))
      .filter((entry) => entry !== undefined),
  );

/** The values a project's `.sandcastle/.env` declares, or nothing when absent. */
const readDeclaredEnv = (repoDir: string): Promise<Record<string, string>> =>
  readFile(join(repoDir, ".sandcastle", ".env"), "utf8").then(
    (content) => parseEnvFile(content),
    () => ({}),
  );

/**
 * A declared key with a value wins over the host environment.
 *
 * This mirrors `EnvResolver.resolveEnv`, which needs the `FileSystem` service.
 * The review Effect has no requirements, so it reads the same file directly.
 */
const resolveEnvValues = (repoDir: string): Promise<Record<string, string>> =>
  readDeclaredEnv(repoDir).then((declared) => {
    const host: Record<string, string | undefined> = { ...process.env };
    const resolved: Record<string, string> = {};
    for (const [key, fileValue] of Object.entries(declared)) {
      const value = fileValue.length > 0 ? fileValue : (host[key] ?? "");
      if (value.length > 0) {
        resolved[key] = value;
      }
    }
    return resolved;
  });

/**
 * Resolve PR-Agent's environment from the orchestrated workspace, falling back
 * to the host process's own `.sandcastle/.env`. Workspace values win when both
 * declare the same key.
 */
export const resolvePrAgentEnv = (
  workspaceCwd: string,
): Promise<Record<string, string>> => {
  const hostCwd = process.cwd();
  return resolveEnvValues(workspaceCwd).then((workspace) =>
    workspaceCwd === hostCwd
      ? workspace
      : resolveEnvValues(hostCwd).then((host) => ({ ...host, ...workspace })),
  );
};

const firstSet = (
  ...values: readonly (string | undefined)[]
): string | undefined =>
  values.find((value) => value !== undefined && value !== "");

/** Share one credential between PR-Agent settings and LiteLLM's environment. */
const applyCredential = (
  env: NodeJS.ProcessEnv,
  resolved: Record<string, string>,
): string | undefined => {
  // A configured gateway key must not be replaced by the OpenCode fallback.
  const credential = firstSet(
    resolved.OPENAI__KEY,
    resolved.OPENAI_API_KEY,
    env.OPENAI__KEY,
    env.OPENAI_API_KEY,
    env.OPENCODE_API_KEY,
  );
  if (credential !== undefined) {
    env.OPENAI__KEY = credential;
    env.OPENAI_API_KEY = credential;
  }
  return credential;
};

/** Point an OpenCode-keyed run at the gateway unless a base is configured. */
const applyApiBase = (
  env: NodeJS.ProcessEnv,
  credential: string | undefined,
): string | undefined => {
  const configuredBase = firstSet(
    env.OPENAI__API_BASE,
    env.OPENAI_BASE_URL,
    env.OPENAI_API_BASE,
  );
  const usesOpenCodeKey =
    configuredBase === undefined &&
    credential !== undefined &&
    credential === env.OPENCODE_API_KEY;
  if (usesOpenCodeKey) {
    env.OPENAI__API_BASE = GO_BASE;
  }
  return configuredBase;
};

/** Fill in the gateway model and the token budget it cannot infer itself. */
const applyModelDefaults = (
  env: NodeJS.ProcessEnv,
  configuredBase: string | undefined,
): void => {
  const usingGo = firstSet(env.OPENAI__API_BASE, configuredBase) === GO_BASE;
  if (usingGo && env.CONFIG__MODEL === undefined) {
    env.CONFIG__MODEL = DEFAULT_GO_MODEL;
  }
  // PR-Agent does not know this model's 1M-token window from LiteLLM metadata,
  // so give it an explicit budget unless the host configured one.
  if (
    env.CONFIG__MODEL !== undefined &&
    env.CONFIG__CUSTOM_MODEL_MAX_TOKENS === undefined
  ) {
    env.CONFIG__CUSTOM_MODEL_MAX_TOKENS = DEFAULT_MAX_TOKENS;
  }
  if (usingGo && env.LITELLM__EXTRA_HEADERS === undefined) {
    env.LITELLM__EXTRA_HEADERS = JSON.stringify({
      "x-opencode-session": "sandcastle",
    });
  }
};

/** Never let a repository redirect PR-Agent's config loading. */
const stripRepositoryConfigRedirects = (env: NodeJS.ProcessEnv): void => {
  delete env.PR_AGENT_CONFIG_FILE;
  delete env.PR_AGENT_EXTRA_CONFIG_URL;
  delete env.PR_AGENT_CONFIG_BRANCH;
};

/**
 * Build the host environment for PR-Agent, merging `.sandcastle/.env` and
 * stripping any variable that could redirect PR-Agent to a repository config.
 */
export const prAgentEnv = (
  resolved: Record<string, string> = {},
): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env, ...resolved };
  const credential = applyCredential(env, resolved);
  const configuredBase = applyApiBase(env, credential);
  applyModelDefaults(env, configuredBase);
  stripRepositoryConfigRedirects(env);
  return env;
};
