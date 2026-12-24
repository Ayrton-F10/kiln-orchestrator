/**
 * The vocabulary of `kiln doctor`: a finding, a check's outcome, and the
 * setup the checks run against. Shared by the host and sandbox halves so
 * they print the same shape of result.
 */

import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";

import type { Severity } from "./kiln/display/DisplayService.js";
import {
  defaultSandboxProvider,
  getAgent,
} from "./kiln/adapters/projectCatalog.js";
import type { AgentEntry } from "./kiln/adapters/projectCatalog.js";
import type { ScaffoldConfig } from "./kiln/adapters/projectSetup.js";

import type { PiCatalog } from "./kiln/provision/pi/piConfig.js";
import type { CascadeDoctorState } from "./orchestrate/cascade/doctor.js";

export type { CascadeDoctorState } from "./orchestrate/cascade/doctor.js";
export { cascadeSandboxCheck } from "./orchestrate/cascade/doctor.js";

/** A check's outcome. `skip` is for a check that doesn't apply. */
export type DoctorStatus = "ok" | "warn" | "fail" | "skip";

/** One finding. */
export interface DoctorCheck {
  /** What was checked, e.g. "pi model catalog". */
  readonly title: string;
  readonly status: DoctorStatus;
  /** The finding, in one line. */
  readonly detail: string;
  /** What to do about it, when the finding needs action. */
  readonly hint?: string;
}

/** The doctor's findings, and what they add up to. */
export interface DoctorReport {
  readonly checks: readonly DoctorCheck[];
  readonly failures: number;
  readonly warnings: number;
}

/** Count the failures and warnings in a set of checks. */
export const summarizeChecks = (
  checks: readonly DoctorCheck[],
): DoctorReport => ({
  checks,
  failures: checks.filter((check) => check.status === "fail").length,
  warnings: checks.filter((check) => check.status === "warn").length,
});

/** A check, as one block of text: the finding, then what to do about it. */
export const formatDoctorCheck = (check: DoctorCheck): string =>
  check.hint === undefined
    ? `${check.title} — ${check.detail}`
    : `${check.title} — ${check.detail}\n→ ${check.hint}`;

/** How a check's status is shown. */
export const doctorSeverity = (status: DoctorStatus): Severity => {
  switch (status) {
    case "ok": {
      return "success";
    }
    case "warn": {
      return "warn";
    }
    case "fail": {
      return "error";
    }
    case "skip": {
      return "info";
    }
  }
};

/** What the checks add up to, in one line. */
export const formatDoctorSummary = (report: DoctorReport): string => {
  if (report.failures > 0) {
    return `${report.failures} check${report.failures === 1 ? "" : "s"} failed.`;
  }
  if (report.warnings > 0) {
    return `Nothing failed, but ${report.warnings} warning${report.warnings === 1 ? "" : "s"}.`;
  }
  return "Nothing to fix.";
};

// ---------------------------------------------------------------------------
// The setup under test
// ---------------------------------------------------------------------------

/** Overrides from the command line. */
export interface DoctorOverrides {
  readonly agent?: string;
  readonly model?: string;
  readonly sandbox?: string;
}

/** The setup the doctor checks: which agent, which model, which sandbox. */
export interface DoctorSetup {
  readonly cwd: string;
  readonly agent: AgentEntry;
  readonly model: string;
  readonly sandbox: string;
  readonly issueTracker: string | undefined;
}

/** The agent the doctor assumes when a project says nothing. */
const DEFAULT_AGENT = "claude-code";

/** An agent name that isn't in the registry, kept so the doctor can report it. */
const unknownAgent = (name: string): AgentEntry => ({
  name,
  label: name,
  defaultModel: "",
  factoryImport: name,
  dockerfileTemplate: "",
  envExample: "",
  setupCommand: "",
  hostCli: { command: name, install: "" },
  credentialEnvVars: [],
});

/**
 * The setup to check: the command line wins over `.sandcastle/config.json`,
 * which wins over the defaults. An unknown agent is kept as a name rather
 * than a crash — the doctor reports it like any other finding.
 */
export const resolveDoctorSetup = (params: {
  readonly cwd: string;
  readonly config: ScaffoldConfig | undefined;
  readonly overrides: DoctorOverrides;
}): Effect.Effect<DoctorSetup, never, FileSystem.FileSystem> =>
  Effect.sync(() => {
    const { cwd, config, overrides } = params;
    const agentName = overrides.agent ?? config?.agent ?? DEFAULT_AGENT;
    const sandbox =
      overrides.sandbox ?? config?.sandboxProvider ?? defaultSandboxProvider();
    const agent = getAgent(agentName) ?? unknownAgent(agentName);
    return {
      cwd,
      agent,
      model: overrides.model ?? config?.model ?? agent.defaultModel,
      sandbox,
      issueTracker: config?.issueTracker,
    };
  });

/** The credential the agent needs. */
export interface RequiredCredential {
  /**
   * The env vars that can carry it. They are alternatives: the agent is
   * authenticated when any one of them is declared and set.
   */
  readonly vars: readonly string[];
}

/** Everything the doctor needs to check a project. */
export interface DoctorOptions {
  readonly cwd: string;
  readonly config: ScaffoldConfig | undefined;
  readonly overrides: DoctorOverrides;
}

/** What both phases of the doctor work from. */
export interface DoctorContext {
  readonly setup: DoctorSetup;
  /** The env vars `.sandcastle/.env` declares, with the values it gives. */
  readonly declared: Record<string, string>;
  /** The host's pi catalog, when the agent is pi. */
  readonly catalog: PiCatalog | undefined;
  /** Cascade gateway depth, when the project configures it. */
  readonly cascade: CascadeDoctorState;
  /** The credential the agent needs. */
  readonly credential: RequiredCredential;
}

/** Whether a provider runs an image. Shared by both phases. */
export const isImageProvider = (name: string): boolean =>
  name === "docker" || name === "podman";
