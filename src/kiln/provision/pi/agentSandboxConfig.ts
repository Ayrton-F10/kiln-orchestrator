/**
 * The host-side agent configuration a sandbox needs.
 *
 * A sandbox gets a private home (ADR 0024), so an agent inside it starts with
 * none of the host's configuration. Pi resolves a `provider/model` id against
 * the catalog in its config dir, so a model the host knows through a custom
 * provider is missing inside the sandbox. This module copies that catalog
 * into the sandbox's pi config dir.
 *
 * The credentials the catalog references stay where they belong: pi resolves
 * them against the sandbox's own environment, so a key declared in
 * `.sandcastle/.env` reaches it like any other credential. Only pi has
 * host-side configuration Sandcastle knows how to carry; the other agents
 * authenticate with env vars alone.
 */

import { posix, resolve } from "node:path";
import { Effect } from "effect";
import { shellEscape } from "../../../AgentProvider.js";
import type { AgentProvider } from "../../../AgentProvider.js";
import type { CopyError, ExecError } from "../../engine/errors.js";

import {
  PI_MODELS_FILE,
  piSandboxConfigDir,
  readPiModelsConfig,
} from "./piConfig.js";

/** The home a sandbox reports when its handle doesn't. */
const DEFAULT_SANDBOX_HOME = "/home/agent";

/** The sandbox operations the copy needs. */
export interface ConfigurableSandbox {
  /** Run a command in the sandbox. */
  readonly exec: (
    command: string,
  ) => Effect.Effect<{ readonly stdout: string }, ExecError>;
  /** Copy a host file to a path in the sandbox. */
  readonly copyIn: (
    hostPath: string,
    sandboxPath: string,
  ) => Effect.Effect<void, CopyError>;
}

/**
 * The home directory commands in a sandbox see as `HOME`. The bind-mount
 * handles report it; an isolated sandbox has to be asked.
 */
const sandboxHomeOf = (
  sandbox: ConfigurableSandbox,
  handle: { readonly sandboxHomedir?: string } | undefined,
): Effect.Effect<string> => {
  const reported = handle?.sandboxHomedir ?? "";
  return reported === ""
    ? sandbox.exec("echo $HOME").pipe(
        Effect.map((result) => result.stdout.trim()),
        Effect.orElseSucceed(() => DEFAULT_SANDBOX_HOME),
      )
    : Effect.succeed(reported);
};

/**
 * Copy the agent's host-side configuration into the sandbox.
 *
 * Pi's model catalog lands in the sandbox's pi config dir, which is where pi
 * looks for it: `$HOME/.pi/agent`, the default when `PI_CODING_AGENT_DIR` is
 * unset. A sandbox that shares the host's home already has the host's
 * catalog, and copying it onto itself would empty the file.
 */
const copyAgentConfigIntoSandbox = (params: {
  readonly agent: AgentProvider;
  readonly sandbox: ConfigurableSandbox;
  readonly sandboxHome: string;
}): Effect.Effect<void, ExecError | CopyError> => {
  const configDir = piSandboxConfigDir(params.sandboxHome);
  const destination = posix.join(configDir, PI_MODELS_FILE);
  return Effect.promise(() => readPiModelsConfig()).pipe(
    Effect.flatMap((models) => {
      if (models === undefined) {
        return Effect.void;
      }
      if (resolve(destination) === resolve(models.path)) {
        return Effect.void;
      }
      return params.sandbox.exec(`mkdir -p ${shellEscape(configDir)}`).pipe(
        Effect.flatMap(() => params.sandbox.copyIn(models.path, destination)),
        Effect.asVoid,
      );
    }),
  );
};

/**
 * Give the agent the host-side configuration it needs inside the sandbox.
 *
 * Only pi has any: its model catalog names the providers and models it can
 * reach, and the sandbox's private home has none of them. Every other agent
 * authenticates with env vars alone, which the sandbox already carries.
 */
export const prepareAgentConfigInSandbox = (params: {
  readonly agent: AgentProvider;
  readonly sandbox: ConfigurableSandbox;
  readonly handle: { readonly sandboxHomedir?: string } | undefined;
}): Effect.Effect<void, ExecError | CopyError> => {
  if (params.agent.name !== "pi") {
    return Effect.void;
  }
  return sandboxHomeOf(params.sandbox, params.handle).pipe(
    Effect.flatMap((sandboxHome) =>
      copyAgentConfigIntoSandbox({
        agent: params.agent,
        sandbox: params.sandbox,
        sandboxHome,
      }),
    ),
  );
};
