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

/**
 * A verdict the orchestration must not walk past.
 *
 * A harness or environment failure is inherently unsafe to continue from, and
 * an ambiguous case the supervisor itself wants to stand down is a decision to
 * take, not a wave to skip. A deliverable failure that only recommends a
 * resume keeps the rest of the run moving.
 */
export const shouldStandDown = (verdict: SupervisionVerdict): boolean =>
  isMachinery(verdict) ||
  verdict.recommendation === "stand-down" ||
  verdict.recommendation === "file";

/** A confident, actionable deliverable failure: worth one automatic retry. */
export const shouldResume = (verdict: SupervisionVerdict): boolean =>
  verdict.class === "deliverable" &&
  verdict.confidence === "high" &&
  verdict.recommendation === "resume" &&
  verdict.resumeInstructions !== undefined;
