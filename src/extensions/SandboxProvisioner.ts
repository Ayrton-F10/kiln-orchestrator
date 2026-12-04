import type { AgentProvider } from "../AgentProvider.js";

/**
 * The sandbox operations a provisioner's `beforeAgentRun` hook may use.
 *
 * This mirrors the core `SandboxService` (and `ConfigurableSandbox`), narrowed
 * to the two operations a provisioner needs: run a command and copy a host
 * file in. Like the sandbox provider handles, it is promise-based, so Effect
 * stays out of the published types; the core adapts its Effect-based sandbox
 * at this boundary.
 */
export interface SandboxProvisionerSandbox {
  /** Run a command in the sandbox and collect its stdout. */
  readonly exec: (command: string) => Promise<{ readonly stdout: string }>;
  /** Copy a file or directory from the host into the sandbox. */
  readonly copyIn: (hostPath: string, sandboxPath: string) => Promise<void>;
}

/**
 * What a provisioner's `beforeAgentRun` hook receives.
 *
 * It carries the sandbox operations the hook may use, the agent the run is
 * about to invoke (a provisioner may carry host-side configuration the agent
 * needs), the repository directory inside the sandbox, and the sandbox's home
 * directory when the provider reports one.
 */
export interface SandboxProvisionerInput {
  /** The sandbox operations the hook may use. */
  readonly sandbox: SandboxProvisionerSandbox;
  /** The agent provider the run is about to invoke. */
  readonly agent: AgentProvider;
  /** The repository directory inside the sandbox. */
  readonly repoDir: string;
  /** The sandbox's home directory, when the provider reports one. */
  readonly sandboxHomedir?: string;
}

/**
 * Prepares a sandbox before the agent runs in it.
 *
 * A run invokes each provisioner's `beforeAgentRun` once per sandbox, before
 * the agent starts. A provisioner that throws or rejects does not fail the
 * run: its failure is swallowed, matching the observer seam.
 *
 * The sibling `RunObserver` seam is promise-based for the same reason, and the
 * core invokes both the same way.
 */
export interface SandboxProvisioner {
  /** Stable identifier for this provisioner. */
  readonly id: string;
  /**
   * Called once per sandbox, before the agent runs in it.
   *
   * The hook may `exec` commands and `copyIn` host files to prepare the
   * sandbox. A failure is treated like a throw: the run continues.
   */
  readonly beforeAgentRun?: (
    input: SandboxProvisionerInput,
  ) => void | Promise<void>;
}
