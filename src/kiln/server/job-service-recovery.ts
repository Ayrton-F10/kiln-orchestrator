/**
 * Recovering, reaping and stopping jobs: a lease from a previous daemon is
 * dead-lettered on start, an expired lease is reaped periodically, and every
 * live worker gets a grace period on shutdown.
 */

import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import {
  appendEvent,
  closeOpenAttempts,
  liveLease,
} from "./job-service-context.js";
import type { ActiveJob, ServiceContext } from "./job-service-context.js";
import { interruptLease } from "./job-service-settle.js";
import type { StoredJob } from "./job-types.js";

const RESTART_REASON = "The Kiln server restarted while this job was running.";
const ORPHAN_REASON = "The job had no live worker or lease.";

/** Dead-letter an open job nothing is running, with a case a person can read. */
const deadLetterOpen = (
  context: ServiceContext,
  job: StoredJob,
  reason: string,
): void => {
  context.store.jobs.recordIncident({
    id: randomUUID(),
    jobId: job.id,
    kind: "orphaned",
    status: "open",
    detail: reason,
    data: { status: job.status },
  });
  closeOpenAttempts(context.store, {
    jobId: job.id,
    status: "interrupted",
    error: reason,
  });
  context.store.jobs.setStatus(job.id, "dead_letter");
  appendEvent(context.store, {
    jobId: job.id,
    type: "job_dead_lettered",
    data: { status: "dead_letter", error: reason },
  });
};

/**
 * Settle a lease left by a previous daemon. This process owns the store now,
 * and it cannot know how far the dead run got, so the job is dead-lettered for
 * a person to retry rather than silently run twice.
 */
export const recoverJobs = (context: ServiceContext): readonly string[] => {
  const affected = new Set<string>();
  const lease = context.store.jobs.readLease();
  if (lease !== undefined) {
    interruptLease({
      store: context.store,
      lease,
      reason: RESTART_REASON,
      outcome: "dead_letter",
    });
    affected.add(lease.jobId);
  }
  for (const job of context.store.jobs.listOpen()) {
    if (affected.has(job.id)) {
      continue;
    }
    deadLetterOpen(context, job, RESTART_REASON);
    affected.add(job.id);
  }
  return [...affected];
};

/**
 * The periodic supervisor sweep: interrupt an expired lease, and dead-letter an
 * open job that has neither a live worker here, a pending retry, nor a live
 * lease. Runs on start and every `reaperIntervalMs`.
 */
export const reapJobs = (context: ServiceContext): readonly string[] => {
  const affected = new Set<string>();
  for (const lease of context.store.jobs.expiredLeases()) {
    interruptLease({
      store: context.store,
      lease,
      reason: "The workspace lease expired without a heartbeat.",
      outcome: "dead_letter",
    });
    affected.add(lease.jobId);
  }
  const live = liveLease(context.store);
  for (const job of context.store.jobs.listOpen()) {
    if (affected.has(job.id)) {
      continue;
    }
    // A running worker, a pending retry, or another job's live lease means
    // this row is still owned.
    if (
      context.active.has(job.id) ||
      context.retries.has(job.id) ||
      live?.jobId === job.id
    ) {
      continue;
    }
    deadLetterOpen(context, job, ORPHAN_REASON);
    affected.add(job.id);
  }
  return [...affected];
};

/** Give one worker a grace period, then force it and wait for the exit. */
const closeWorker = (active: ActiveJob, graceMs: number): Promise<void> => {
  active.cancelled = true;
  active.worker.handle.kill("SIGTERM");
  const exit = active.worker.handle.exited;
  return Promise.race([
    exit.then(() => "exited"),
    sleep(graceMs).then(() => "timeout"),
  ])
    .then((outcome) => {
      if (outcome === "timeout") {
        active.worker.handle.kill("SIGKILL");
      }
      return exit;
    })
    .then(() => undefined);
};

export const closeJobs = (context: ServiceContext): Promise<void> =>
  Promise.all(
    [...context.active.values()].map((active) =>
      closeWorker(active, context.killGraceMs),
    ),
  ).then(() => undefined);
