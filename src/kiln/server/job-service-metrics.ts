/**
 * The job service's health/metrics view: durable counts from the store plus the
 * live workers, pending retries and workspace lease this daemon holds.
 */

import type { ServiceContext } from "./job-service-context.js";
import type { JobMetrics } from "./job-service-types.js";

export const jobMetrics = (context: ServiceContext): JobMetrics => {
  const byStatus = context.store.jobs.statusCounts();
  const total = Object.values(byStatus).reduce((sum, count) => sum + count, 0);
  const lease = context.store.jobs.readLease();
  return {
    total,
    byStatus,
    activeWorkers: context.active.size,
    pendingRetries: context.retries.size,
    lease:
      lease === undefined
        ? undefined
        : { jobId: lease.jobId, expiresAt: lease.expiresAt },
  };
};
