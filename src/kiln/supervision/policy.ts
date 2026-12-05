/**
 * What a verdict authorises.
 *
 * Kept in one place so the orchestration, the offline CLI, and any future
 * dashboard action agree on what "high confidence", "stand down" and "resume"
 * mean. The supervisor proposes; this decides what may be done automatically.
 */

import type { SupervisionVerdict } from "./verdict.js";

/** A failure the worker cannot fix: the harness or the host is at fault. */
export const isMachinery = (verdict: SupervisionVerdict): boolean =>
  verdict.class === "harness" || verdict.class === "environment";

/** A confident, actionable deliverable failure: worth one automatic retry. */
export const shouldResume = (verdict: SupervisionVerdict): boolean =>
  verdict.class === "deliverable" &&
  verdict.confidence === "high" &&
  verdict.recommendation === "resume" &&
  verdict.resumeInstructions !== undefined;
