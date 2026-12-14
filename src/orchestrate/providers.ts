import {
  claudeCode,
  codex,
  copilot,
  cursor,
  opencode,
  pi,
  getAgent,
  getSandboxProvider,
  bwrap,
  docker,
  noSandbox,
  podman,
  seatbelt,
} from "../kiln/sandcastle.js";
import type {
  AgentProvider,
  PackageCacheSetting,
  SandboxProvider,
} from "../kiln/sandcastle.js";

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

/**
 * Build a fresh sandbox provider. init's registry names all resolve here.
 *
 * The project's package-cache setting rides along: the provider mounts the
 * host's caches so an install inside the sandbox reuses what the host
 * already has.
 */
export const makeSandboxProvider = (
  name: string,
  options: { readonly packageCaches?: PackageCacheSetting } = {},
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
      return noSandbox();
    }
    default: {
      throw new Error(`Unsupported sandbox provider "${name}".`);
    }
  }
};
