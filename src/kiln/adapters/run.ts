// Run execution: agents, sandbox providers and their result shapes.

export {
  Output,
  claudeCode,
  codex,
  copilot,
  cursor,
  pi,
} from "@ai-hero/sandcastle";
export {
  createSandbox,
  opencode,
  run,
} from "../engine/index.js";
export { shellEscape } from "../shellEscape.js";
export type {
  AgentProvider,
  AgentStreamEvent,
} from "@ai-hero/sandcastle";
export type { CapturedRunDiff } from "../observability/runDiff.js";
export type {
  LoggingOption,
  RunOptions,
  RunResult,
  SandboxProvider,
} from "../engine/index.js";
export type { VcsChange } from "../jj/jjWorkspaceTypes.js";
export { bwrap } from "../../sandboxes/bwrap.js";
export { docker } from "../../sandboxes/docker.js";
export { noSandbox } from "../../sandboxes/no-sandbox.js";
export { podman } from "../../sandboxes/podman.js";
export { seatbelt } from "../../sandboxes/seatbelt.js";
