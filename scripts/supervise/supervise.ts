/**
 * One supervision pass: assemble the evidence, ask for a verdict, write the
 * case. Kept separate from the CLI so the orchestration can call it in-process
 * later, and so a test can run it without a terminal.
 */

import { readFile } from "node:fs/promises";
import type { Evidence } from "./evidence.js";
import { buildEvidence } from "./evidence.js";
import {
  assertActionable,
  fingerprintFor,
  writeIncident,
  writeResumeInstructions,
} from "./incident.js";
import { callSupervisor } from "./model.js";
import type { SupervisorModel } from "./model.js";
import { buildPrompt } from "./prompt.js";
import {
  latestFailedSubject,
  loadState,
  subjectForRun,
  SupervisionError,
} from "./state.js";
import { parseVerdict } from "./verdict.js";
import type { SupervisionVerdict } from "./verdict.js";

/** Which run to supervise. */
export interface Selection {
  /** Repository root holding `.sandcastle/`. */
  readonly root: string;
  /** The run to supervise. Takes precedence over `latestFailed`. */
  readonly runId?: string;
  /** Supervise the newest failed deliverable instead of a named run. */
  readonly latestFailed?: boolean;
}

export interface SuperviseOptions extends Selection {
  /** The model to ask. Defaults to the environment's supervisor model. */
  readonly model: SupervisorModel;
  /** A canned verdict, for tests and dry runs. Skips the model call. */
  readonly verdictFile?: string;
  /** Skip writing the incident. */
  readonly write?: boolean;
  /** Build the prompt even when a canned verdict is used. */
  readonly includePrompt?: boolean;
  readonly now?: Date;
}

export interface SupervisionResult {
  readonly evidence: Evidence;
  readonly prompt: string | undefined;
  readonly verdict: SupervisionVerdict;
  readonly model: SupervisorModel;
  readonly fingerprint: string;
  readonly occurrences: number | undefined;
  readonly incidentPath: string | undefined;
  readonly resumePath: string | undefined;
}

const selectSubject = (
  state: Awaited<ReturnType<typeof loadState>>,
  selection: Selection,
) => {
  if (selection.runId !== undefined) {
    return subjectForRun(state, selection.runId);
  }
  if (selection.latestFailed === true) {
    const subject = latestFailedSubject(state);
    if (subject === undefined) {
      throw new SupervisionError(
        "No failed deliverable in the dashboard state. Pass --run <runId>.",
      );
    }
    return subject;
  }
  throw new SupervisionError("Pass --run <runId> or --latest-failed.");
};

/** Load the subject's evidence and render the prompt, without calling a model. */
export const collectEvidence = async (
  selection: Selection,
): Promise<{ readonly evidence: Evidence; readonly prompt: string }> => {
  const state = await loadState(selection.root);
  const subject = selectSubject(state, selection);
  const evidence = await buildEvidence(selection.root, state, subject);
  return { evidence, prompt: buildPrompt(evidence) };
};

/** Run the supervisor once and return its verdict and case. */
export const supervise = async (
  options: SuperviseOptions,
): Promise<SupervisionResult> => {
  const { evidence, prompt } = await collectEvidence(options);
  const verdict =
    options.verdictFile === undefined
      ? parseVerdict(
          await callSupervisor({ prompt, model: options.model }),
        )
      : parseVerdict(await readFile(options.verdictFile, "utf8"));
  assertActionable(verdict);
  const fingerprint = fingerprintFor(evidence, verdict);
  if (options.write === false) {
    return {
      evidence,
      prompt: options.includePrompt === true ? prompt : undefined,
      verdict,
      model: options.model,
      fingerprint,
      occurrences: undefined,
      incidentPath: undefined,
      resumePath: undefined,
    };
  }
  const incident = await writeIncident({
    root: options.root,
    evidence,
    verdict,
    fingerprint,
    now: options.now ?? new Date(),
  });
  const resumePath = await writeResumeInstructions({
    root: options.root,
    fingerprint,
    verdict,
  });
  return {
    evidence,
    prompt: options.includePrompt === true ? prompt : undefined,
    verdict,
    model: options.model,
    fingerprint,
    occurrences: incident.occurrences,
    incidentPath: incident.path,
    resumePath,
  };
};
