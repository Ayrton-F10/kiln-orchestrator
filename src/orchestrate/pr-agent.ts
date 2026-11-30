/**
 * Host-side PR-Agent review engine.
 *
 * The engine is split across sibling modules: the pure report policy, the host
 * environment and process boundary, the review run, and the doctor preflight.
 * This module keeps the public surface they are imported through.
 */

export { prAgentDoctor } from "./pr-agent-doctor.js";
export type { PrAgentDoctorResult } from "./pr-agent-doctor.js";
export { prAgentBinary } from "./pr-agent-env.js";
export { prAgentReviewPaths } from "./pr-agent-paths.js";
export type {
  PrAgentReviewPaths,
  PrAgentReviewRequest,
} from "./pr-agent-paths.js";
export {
  formatReviewFeedback,
  hasSecurityConcerns,
  reviewPolicy,
} from "./pr-agent-report.js";
export type {
  PrAgentCoverage,
  PrAgentFinding,
  PrAgentReport,
  ReviewPolicy,
  ReviewPolicyConfig,
} from "./pr-agent-report.js";
export { runPrAgentReview } from "./pr-agent-review.js";
export type { PrAgentReviewResult } from "./pr-agent-review.js";
