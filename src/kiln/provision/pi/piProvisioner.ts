/**
 * The pi model catalog a sandbox needs, carried through a provisioner hook.
 *
 * A sandbox gets a private home (ADR 0024), so pi inside it starts with none
 * of the host's configuration. Pi resolves a `provider/model` id against the
 * catalog in its config dir (`$HOME/.pi/agent`), so a model the host knows
 * through a custom provider is missing inside the sandbox.
 *
 * This module is the provisioner-backed form of `agentSandboxConfig.ts`: the
 * same copy, on the promise-based hook input, so the core can drive it from
 * its `provisioners` extension point instead of reaching into pi itself. The
 * credentials the catalog references stay where they belong: pi resolves them
 * against the sandbox's own environment, so a key declared in
 * `.sandcastle/.env` reaches it like any other credential.
 */

import { posix, resolve } from "node:path";
import type {
  SandboxProvisioner,
  SandboxProvisionerInput,
} from "../../../extensions/SandboxProvisioner.js";
import {
  PI_MODELS_FILE,
  piSandboxConfigDir,
  readPiModelsConfig,
} from "./piConfig.js";

/** The home a sandbox reports when its handle doesn't. */
const DEFAULT_SANDBOX_HOME = "/home/agent";

/** Single-quote a string for safe use in a POSIX shell command. */
const shellEscape = (s: string): string =>
  `'${s.replaceAll("'", String.raw`'\''`)}'`;

/**
 * The home directory commands in a sandbox see as `HOME`. The bind-mount
 * handles report it; an isolated sandbox has to be asked.
 *
 * A probe that fails and a probe that prints nothing both leave the home
 * unknown: an unset `HOME` makes `echo $HOME` succeed with an empty line, and
 * treating that as a home would put pi's config dir in the sandbox's working
 * directory instead of its home.
 */
const sandboxHomeOf = (input: SandboxProvisionerInput): Promise<string> => {
  const reported = input.sandboxHomedir ?? "";
  if (reported !== "") {
    return Promise.resolve(reported);
  }
  return input.sandbox
    .exec("echo $HOME")
    .then(
      (result) => result.stdout.trim(),
      () => "",
    )
    .then((home) => (home === "" ? DEFAULT_SANDBOX_HOME : home));
};

/**
 * Read the host catalog and copy it into the sandbox's pi config dir.
 *
 * A sandbox that shares the host's home already has the host's catalog, and
 * copying it onto itself would empty the file.
 */
const copyCatalogIntoSandbox = (
  input: SandboxProvisionerInput,
): Promise<void> =>
  readPiModelsConfig().then((models) => {
    if (models === undefined) {
      return;
    }
    return sandboxHomeOf(input).then((sandboxHome) => {
      const configDir = piSandboxConfigDir(sandboxHome);
      const destination = posix.join(configDir, PI_MODELS_FILE);
      if (resolve(destination) === resolve(models.path)) {
        return;
      }
      return input.sandbox
        .exec(`mkdir -p ${shellEscape(configDir)}`)
        .then(() => input.sandbox.copyIn(models.path, destination));
    });
  });

/**
 * Give pi the host-side configuration it needs inside a sandbox.
 *
 * Only pi has any: its model catalog names the providers and models it can
 * reach, and the sandbox's private home has none of them. Every other agent
 * authenticates with env vars alone, which the sandbox already carries, so
 * this leaves their sandboxes untouched.
 */
export const piProvisioner: SandboxProvisioner = {
  id: "kiln:pi-catalog",
  beforeAgentRun: (input) =>
    input.agent.name === "pi" ? copyCatalogIntoSandbox(input) : undefined,
};
