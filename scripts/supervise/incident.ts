/**
 * Turning a verdict into a case.
 *
 * The case is the unit of accountability: one file, one fingerprint, every
 * occurrence recorded against it. The fingerprint is what lets a later run
 * recognise a failure it has already paid for instead of investigating it
 * again. It is built from the evidence, never from the model's wording, so two
 * differently-worded diagnoses of the same failure still meet.
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Evidence } from "./evidence.js";
import { SupervisionError } from "./state.js";
import type { SupervisionVerdict } from "./verdict.js";

const normalize = (text: string): string =>
  text
    .replaceAll(/\d+/gu, "N")
    .replaceAll(/\s+/gu, " ")
    .trim()
    .slice(0, 220);

/** A stable id for the failure, independent of the model's prose. */
export const fingerprintFor = (
  evidence: Evidence,
  verdict: SupervisionVerdict,
): string => {
  const key = [
    evidence.run.phase ?? "unknown",
    normalize(
      evidence.task?.outcome.detail ??
        evidence.run.error ??
        verdict.diagnosis,
    ),
    normalize(verdict.evidence[0] ?? evidence.log.errorWindows[0] ?? ""),
  ].join("\n");
  return createHash("sha256").update(key).digest("hex").slice(0, 12);
};

const occurrencesOf = (text: string): number => {
  const value = /^- occurrences: (?<count>\d+)$/mu.exec(text)?.groups?.["count"];
  return value === undefined ? 0 : Number(value);
};

interface CaseInput {
  readonly evidence: Evidence;
  readonly verdict: SupervisionVerdict;
  readonly fingerprint: string;
  readonly occurrences: number;
  readonly seenAt: string;
}

const caseTitle = (input: CaseInput): string =>
  input.verdict.incident?.title ??
  input.evidence.task?.title ??
  input.evidence.run.label ??
  "Orchestration failure";

const deliverableOf = (evidence: Evidence): string =>
  evidence.task === undefined
    ? "unplanned"
    : `${evidence.task.key} — ${evidence.task.title}`;

const renderHeader = (input: CaseInput): string => {
  const { evidence, verdict, fingerprint, occurrences, seenAt } = input;
  return `# ${caseTitle(input)}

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

const renderBody = (input: CaseInput): string => {
  const { evidence, verdict } = input;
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

/** Write the case, bumping its occurrence count when it already exists. */
export const writeIncident = async (params: {
  readonly root: string;
  readonly evidence: Evidence;
  readonly verdict: SupervisionVerdict;
  readonly fingerprint: string;
  readonly now: Date;
}): Promise<{ readonly path: string; readonly occurrences: number }> => {
  const { root, now } = params;
  const dir = join(root, ".sandcastle", "incidents");
  const path = join(dir, `${params.fingerprint}.md`);
  await mkdir(dir, { recursive: true });
  const previous = await readFile(path, "utf8").catch(() => undefined);
  const occurrences =
    previous === undefined ? 1 : occurrencesOf(previous) + 1;
  const seenAt =
    previous === undefined
      ? now.toISOString()
      : (/^- first seen: (?<seen>.+)$/mu.exec(previous)?.groups?.["seen"] ??
        now.toISOString());
  const input: CaseInput = {
    evidence: params.evidence,
    verdict: params.verdict,
    fingerprint: params.fingerprint,
    occurrences,
    seenAt,
  };
  const occurrence =
    previous === undefined
      ? ""
      : `\n\n## Occurrence ${now.toISOString()}\n\n- run: ${params.evidence.run.id}\n- phase: ${params.evidence.run.phase ?? "?"}\n- diagnosis: ${params.verdict.diagnosis.split("\n")[0] ?? ""}\n`;
  await writeFile(
    path,
    `${renderHeader(input)}\n\n${renderBody(input)}${occurrence}`,
    "utf8",
  );
  return { path, occurrences };
};

/** Write the instructions the next worker would receive, if there are any. */
export const writeResumeInstructions = async (params: {
  readonly root: string;
  readonly fingerprint: string;
  readonly verdict: SupervisionVerdict;
}): Promise<string | undefined> => {
  const { root, fingerprint, verdict } = params;
  if (verdict.resumeInstructions === undefined) {
    return undefined;
  }
  const dir = join(root, ".sandcastle", "incidents");
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${fingerprint}-resume.md`);
  await writeFile(
    path,
    `# Resume instructions\n\n${verdict.resumeInstructions}\n`,
    "utf8",
  );
  return path;
};

/** Reject a verdict that asks to resume something the worker cannot fix. */
export const assertActionable = (verdict: SupervisionVerdict): void => {
  if (
    verdict.recommendation === "resume" &&
    verdict.resumeInstructions === undefined
  ) {
    throw new SupervisionError(
      "The supervisor recommended a resume without instructions; there is nothing to hand the worker.",
    );
  }
};
