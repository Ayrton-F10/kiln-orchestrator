/**
 * Reading one job for the run detail. The browser has no bearer token, so it
 * uses the dashboard's same-origin read-only job route keyed by the
 * orchestration id the run carries.
 */

import { dashboardApi } from "./dashboard-url.js";
import { isJobView } from "./data-source-guards.js";
import { readJson } from "./dom.js";
import type { JobView } from "./types.js";

export const fetchJob = async (
  cwd: string,
  orchestrationId: string,
  signal: AbortSignal,
): Promise<JobView | undefined> => {
  const path = dashboardApi(
    `/api/jobs/by-orchestration/${encodeURIComponent(orchestrationId)}`,
  );
  const url =
    cwd === ""
      ? path
      : `${path}${path.includes("?") ? "&" : "?"}cwd=${encodeURIComponent(cwd)}`;
  const response = await fetch(url, { signal });
  if (response.status === 404) {
    return undefined;
  }
  if (!response.ok) {
    throw new Error(
      `Could not load the job (HTTP ${String(response.status)}).`,
    );
  }
  return readJson(response, isJobView);
};
