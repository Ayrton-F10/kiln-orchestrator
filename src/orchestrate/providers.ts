import {
  claudeCode,
  codex,
  copilot,
  cursor,
  opencode,
  pi,
  bwrap,
  docker,
  noSandbox,
  podman,
  seatbelt,
} from "../kiln/adapters/run.js";
import type { AgentProvider, SandboxProvider } from "../kiln/adapters/run.js";
import {
  getAgent,
  getSandboxProvider,
} from "../kiln/adapters/projectCatalog.js";
import type { PackageCacheSetting } from "../kiln/adapters/projectDependencies.js";
import {
  filterCascadeSandboxEnv,
  withoutProviderCredentials,
} from "./cascade/sandbox.js";

const availableAgents = (): string => listAgentNames().join(", ");

const listAgentNames = (): readonly string[] => [
  "claude-code",
  "pi",
  "codex",
  "cursor",
  "opencode",
  "copilot",
];

/** Build the configured agent provider. Registry names are validated first. */
export const makeAgentProvider = (
  name: string,
  model: string,
): AgentProvider => {
  if (getAgent(name) === undefined) {
    throw new Error(`Unknown agent "${name}". Available: ${availableAgents()}`);
  }
  switch (name) {
    case "claude-code": {
      return claudeCode(model);
    }
    case "pi": {
      return pi(model);
    }
    case "codex": {
      return codex(model);
    }
    case "cursor": {
      return cursor(model);
    }
    case "opencode": {
      return opencode(model, { standalone: true, captureSessions: false });
    }
    case "copilot": {
      return copilot(model);
    }
    default: {
      throw new Error(`Unsupported agent "${name}".`);
    }
  }
};

const availableSandboxProviders = (): readonly string[] => [
  "bwrap",
  "seatbelt",
  "docker",
  "podman",
  "no-sandbox",
];

/** Return a clear message when `name` is not a known agent. */
export const validateAgentName = (name: string): string | undefined =>
  getAgent(name) === undefined
    ? `Unknown agent "${name}". Available: ${availableAgents()}`
    : undefined;

/** Return a clear message when `name` is not a known sandbox provider. */
export const validateSandboxName = (name: string): string | undefined =>
  name !== "no-sandbox" && getSandboxProvider(name) === undefined
    ? `Unknown sandbox provider "${name}". Available: ${availableSandboxProviders().join(", ")}`
    : undefined;

/** Return a clear message when the model is not valid for the agent. */
export const validateModelName = (
  agent: string,
  model: string,
): string | undefined => {
  const trimmed = model.trim();
  if (trimmed === "") {
    return `No model configured for agent "${agent}".`;
  }
  if (/\s/u.test(trimmed)) {
    return `Invalid model "${model}" for agent "${agent}": a model id cannot contain whitespace.`;
  }
  if (agent === "opencode" && !/^[^/]+\/.+$/u.test(trimmed)) {
    return `Invalid model "${model}" for agent "opencode": use a provider/model id.`;
  }
  return undefined;
};

/** Validate the resolved orchestration agent, sandbox, and model. */
export const validateOrchestrationChoices = (choices: {
  readonly agent: string;
  readonly sandbox: string;
  readonly model: string;
}): string | undefined =>
  validateAgentName(choices.agent) ??
  validateSandboxName(choices.sandbox) ??
  validateModelName(choices.agent, choices.model);

/**
 * Build a fresh sandbox provider. init's registry names all resolve here.
 *
 * The project's package-cache setting rides along: the provider mounts the
 * host's caches so an install inside the sandbox reuses what the host
 * already has.
 */
/** Build a sandbox provider for the doctor, filtering provider keys in gateway mode. */
export const makeCascadeSandboxProvider = (
  name: string,
  cascadeEnabled: boolean,
): SandboxProvider => {
  const provider = makeSandboxProvider(name, { cascade: cascadeEnabled });
  return cascadeEnabled ? filterCascadeSandboxEnv(provider) : provider;
};

export const makeSandboxProvider = (
  name: string,
  options: {
    readonly packageCaches?: PackageCacheSetting;
    /** Strip blocked host credentials from a no-sandbox base environment. */
    readonly cascade?: boolean;
  } = {},
): SandboxProvider => {
  if (name !== "no-sandbox" && getSandboxProvider(name) === undefined) {
    throw new Error(
      `Unknown sandbox provider "${name}". Available: ${availableSandboxProviders().join(", ")}`,
    );
  }
  const { packageCaches } = options;
  switch (name) {
    case "bwrap": {
      return bwrap({ packageCaches });
    }
    case "seatbelt": {
      return seatbelt({ packageCaches });
    }
    case "docker": {
      return docker({ packageCaches });
    }
    case "podman": {
      return podman({ packageCaches });
    }
    case "no-sandbox": {
      return options.cascade === true
        ? noSandbox({ baseEnv: withoutProviderCredentials(process.env) })
        : noSandbox();
    }
    default: {
      throw new Error(`Unsupported sandbox provider "${name}".`);
    }
  }
};
