/**
 * Case identity and writing.
 *
 * The fingerprint is built from the evidence, never from the model's wording,
 * so two differently-worded diagnoses of the same failure still meet. Writing
 * the case is one action: the markdown, the resume instructions, and the
 * occurrence count move together.
 */

import type { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { createHash } from "node:crypto";
import type { SupervisionError } from "./errors.js";
import { writeIncident, writeResume } from "./io.js";
import type { Evidence } from "./types.js";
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

/** Write the case and its resume instructions. */
export const writeCase = (params: {
  readonly root: string;
  readonly evidence: Evidence;
  readonly verdict: SupervisionVerdict;
  readonly fingerprint: string;
  readonly now: Date;
}): Effect.Effect<
  {
    readonly occurrences: number;
    readonly incidentPath: string;
    readonly resumePath: string | undefined;
  },
  SupervisionError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const { root, evidence, verdict, fingerprint, now } = params;
    const incident = yield* writeIncident({
      root,
      evidence,
      verdict,
      fingerprint,
      now,
    });
    const resumePath = yield* writeResume({ root, fingerprint, verdict });
    return {
      occurrences: incident.occurrences,
      incidentPath: incident.path,
      resumePath,
    };
  });
