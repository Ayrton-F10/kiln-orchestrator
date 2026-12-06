/**
 * Turning a verdict into a case.
 *
 * The case is the unit of accountability: one file, one fingerprint, every
 * occurrence recorded against it. The fingerprint is built from the evidence,
 * never from the model's wording, so two differently-worded diagnoses of the
 * same failure still meet.
 */

import type { Evidence } from "./types.js";
import type { SupervisionVerdict } from "./verdict.js";

const deliverableOf = (evidence: Evidence): string =>
  evidence.task === undefined
    ? "unplanned"
    : `${evidence.task.key} — ${evidence.task.title}`;

/** The case's identity and state, as a stable header. */
export const renderHeader = (params: {
  readonly evidence: Evidence;
  readonly verdict: SupervisionVerdict;
  readonly fingerprint: string;
  readonly occurrences: number;
  readonly seenAt: string;
}): string => {
  const { evidence, verdict, fingerprint, occurrences, seenAt } = params;
  const title =
    verdict.incident?.title ??
    evidence.task?.title ??
    evidence.run.label ??
    "Orchestration failure";
  return `# ${title}

- fingerprint: ${fingerprint}
- class: ${verdict.class}
- confidence: ${verdict.confidence}
- recommendation: ${verdict.recommendation}
- occurrences: ${occurrences}
- first seen: ${seenAt}
- orchestration: ${evidence.orchestration.name ?? "?"} (${evidence.orchestration.id ?? "?"})
- run: ${evidence.run.label} (${evidence.run.id})
- phase: ${evidence.run.phase ?? "?"}
- deliverable: ${deliverableOf(evidence)}
- workspace: ${evidence.run.workspace ?? "not recorded"}
- log: ${evidence.log.exists ? evidence.log.path : "none"}`;
};

/** The case's findings, evidence, instructions and report. */
export const renderBody = (params: {
  readonly evidence: Evidence;
  readonly verdict: SupervisionVerdict;
}): string => {
  const { evidence, verdict } = params;
  const lines =
    verdict.evidence.length === 0
      ? "_The supervisor quoted no lines._"
      : verdict.evidence.map((line) => `- ${line}`).join("\n");
  return `## Diagnosis

${verdict.diagnosis}

## Evidence

${lines}

## What review said

${evidence.task?.outcome.detail ?? "_No review detail recorded._"}

## Resume instructions

${verdict.resumeInstructions ?? "_Not applicable: this failure is not the work's to fix._"}

## Incident report

${verdict.incident?.body ?? "_The supervisor did not draft an incident body._"}`;
};

/** The resume instructions, as the next worker's guidance file. */
export const renderResume = (verdict: SupervisionVerdict): string =>
  `# Resume instructions\n\n${verdict.resumeInstructions ?? ""}\n`;
