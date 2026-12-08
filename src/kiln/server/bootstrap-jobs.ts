/**
 * The job service half of an owned server start: create the worker log
 * directory, build the service over the workspace store, and settle leases a
 * previous daemon left behind.
 */

import { Effect } from "effect";
import { mkdir } from "node:fs/promises";
import type { StartServerOptions } from "./bootstrap-types.js";
import { createJobService } from "./job-service.js";
import type { JobService } from "./job-service-types.js";
import {
  createJobWorkerSpawner,
  workerLogDirectory,
} from "./job-worker-process.js";
import type { WorkspaceStore } from "./store-types.js";

export type { JobService } from "./job-service-types.js";

/** Start the daemon's job service for one workspace store. */
export const startJobs = (input: {
  readonly options: StartServerOptions;
  readonly store: WorkspaceStore;
}): Effect.Effect<JobService> =>
  Effect.gen(function* () {
    yield* Effect.tryPromise({
      try: () => mkdir(workerLogDirectory(input.options.cwd), { recursive: true }),
      catch: () => undefined,
    }).pipe(Effect.ignore);
    const jobs = createJobService({
      store: input.store,
      workspace: input.options.cwd,
      spawner:
        input.options.jobSpawner ??
        createJobWorkerSpawner({ workspace: input.options.cwd }),
      writer: `kiln-server-${String(process.pid)}`,
      ...(input.options.heartbeatMs === undefined
        ? {}
        : { heartbeatMs: input.options.heartbeatMs }),
    });
    // A lease from a previous daemon can never be live: this process now owns
    // the workspace's store lock, so its worker is gone.
    yield* Effect.sync(() => {
      jobs.recover();
    });
    return jobs;
  });
