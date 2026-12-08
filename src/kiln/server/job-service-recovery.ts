/**
 * Recovering and stopping jobs: a lease from a previous daemon is settled on
 * start, and every live worker gets a grace period on shutdown.
 */

import { setTimeout as sleep } from "node:timers/promises";
import { appendEvent, closeOpenAttempts } from "./job-service-context.js";
import type { ActiveJob, ServiceContext } from "./job-service-context.js";
import { interruptLease } from "./job-service-settle.js";

/** Settle a lease left by a previous daemon. This process owns the store now. */
export const recoverJobs = (
  context: ServiceContext,
): readonly string[] => {
  const affected: string[] = [];
  const lease = context.store.jobs.readLease();
  if (lease !== undefined) {
    interruptLease(
      context.store,
      lease,
      "The Kiln server restarted while this job was running.",
    );
    affected.push(lease.jobId);
  }
  for (const job of context.store.jobs.list(200)) {
    if (job.status !== "running" && job.status !== "leased") {
      continue;
    }
    context.store.jobs.setStatus(job.id, "failed");
    closeOpenAttempts(context.store, {
      jobId: job.id,
      status: "interrupted",
      error: "The Kiln server restarted while this job was running.",
    });
    appendEvent(context.store, {
      jobId: job.id,
      type: "job_interrupted",
      data: { reason: "The Kiln server restarted while this job was running." },
    });
    affected.push(job.id);
  }
  return [...new Set(affected)];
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

