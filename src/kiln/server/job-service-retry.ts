/**
 * The supervisor's deterministic retry policy: exponential backoff with a
 * jitter derived from the job id and attempt, bounded by `retryMaxMs`.
 */

import type { ActiveJob, ServiceContext } from "./job-service-context.js";

/** A retry the supervisor should schedule after a transient failure. */
export interface RetryPlan {
  /** Delay before the next attempt. */
  readonly delayMs: number;
  /** The attempt that just failed, for the timeline. */
  readonly attempt: number;
  /** The attempt the retry will be. */
  readonly nextAttempt: number;
}

/**
 * Deterministic jitter: a small offset derived from the job id and attempt,
 * so several jobs do not retry at the same instant without a random source.
 */
const jitter = (jobId: string, attempt: number, baseMs: number): number => {
  if (baseMs <= 1) {
    return 0;
  }
  let hash = 0;
  for (const char of `${jobId}:${String(attempt)}`) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % Number.MAX_SAFE_INTEGER;
  }
  return hash % baseMs;
};

/** Exponential backoff with jitter, bounded by `retryMaxMs`. */
const retryDelay = (
  context: ServiceContext,
  jobId: string,
  attempt: number,
): number => {
  const exponential = context.retryBaseMs * 2 ** Math.max(0, attempt - 1);
  const bounded = Math.min(context.retryMaxMs, exponential);
  return Math.min(
    context.retryMaxMs,
    bounded + jitter(jobId, attempt, context.retryBaseMs),
  );
};

/**
 * Whether a failed attempt may be retried. The supervisor is deterministic:
 * only a transient worker failure (exit, timeout) is retried; an abort and a
 * lost lease are not, and an exhausted budget dead-letters the job.
 */
export const retryPlan = (
  context: ServiceContext,
  active: ActiveJob,
): RetryPlan | "dead_letter" => {
  const used = context.store.jobs.listAttempts(active.job.id).length;
  if (used >= active.job.maxAttempts) {
    return "dead_letter";
  }
  return {
    delayMs: retryDelay(context, active.job.id, used),
    attempt: used,
    nextAttempt: used + 1,
  };
};
