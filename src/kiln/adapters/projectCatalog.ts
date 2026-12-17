// Project catalog: agents, issue trackers, templates and sandbox providers.

export {
  getAgent,
  getIssueTracker,
  getSandboxProvider,
  listAgents,
  listIssueTrackers,
  listSandboxProviderChoices,
  listSandboxProviders,
  listTemplates,
  sandboxProviderPreflightWarning,
} from "../engine/init.js";
export type {
  AgentEntry,
  IssueTrackerEntry,
  ReviewAgent,
  SandboxProviderEntry,
} from "../engine/init.js";

/**
 * The sandbox provider a host defaults to: its own native provider
 * (Bubblewrap on Linux, Seatbelt on macOS), or Docker where the host has no
 * native one.
 */
export const defaultSandboxProvider = (
  platform: NodeJS.Platform = process.platform,
): string => {
  if (platform === "linux") {
    return "bwrap";
  }
  if (platform === "darwin") {
    return "seatbelt";
  }
  return "docker";
};
