/**
 * The worker side of a job: one process per orchestration.
 *
 * The daemon starts this process in its own group and owns the job row; the
 * worker only runs the orchestration. It publishes through the daemon's
 * dashboard over HTTP, so the whole agent output lands in the same place the
 * in-process path puts it.
 */

import type { FileSystem, HttpClient } from "@effect/platform";
import { Data, Effect } from "effect";
import type { Display } from "../display/Display.js";
import { orchestrateRepo } from "../../OrchestrateServiceRun.js";
import { readServerEntry } from "../server/discovery.js";
import { jobFlagsSchema, toOrchestrateFlags } from "../server/job-payload.js";
import type { JobFlags } from "../server/job-payload.js";
import { createRemoteDashboard } from "./dashboard.js";
import { readJob } from "./jobs.js";
import type { RemoteJob } from "./jobs.js";

/** A worker could not start or run its job. */
export class JobWorkerError extends Data.TaggedError("JobWorkerError")<{
  readonly message: string;
}> {}

const complain = (cause: unknown): JobWorkerError =>
  new JobWorkerError({
    message: cause instanceof Error ? cause.message : String(cause),
  });

/**
 * Run one job in this process: read it from the daemon, then run the existing
 * orchestration against the daemon's dashboard. SIGTERM and SIGINT abort it,
 * so the daemon's group signal unwinds sandboxes instead of orphaning them.
 */
export const runJobWorker = (
  id: string,
): Effect.Effect<
  void,
  JobWorkerError,
  FileSystem.FileSystem | Display | HttpClient.HttpClient
> =>
  Effect.gen(function* () {
    const entry = yield* Effect.tryPromise({
      try: () => readServerEntry(),
      catch: complain,
    });
    if (entry === undefined) {
      return yield* new JobWorkerError({
        message: "The Kiln server is not running.",
      });
    }
    const target = { url: entry.url, token: entry.token };
    const job = yield* readJob(target, id).pipe(Effect.mapError(complain));
    const flags = jobFlagsSchema.safeParse(job.payload.flags);
    if (!flags.success) {
      return yield* new JobWorkerError({
        message: "The job's orchestration flags are invalid.",
      });
    }
    return yield* runOrchestration({
      id,
      target,
      job,
      flags: flags.data,
    });
  });

/** Run the job's orchestration against the daemon dashboard. */
const runOrchestration = (input: {
  readonly id: string;
  readonly target: { readonly url: string; readonly token: string };
  readonly job: RemoteJob;
  readonly flags: JobFlags;
}): Effect.Effect<
  void,
  JobWorkerError,
  FileSystem.FileSystem | Display | HttpClient.HttpClient
> =>
  Effect.gen(function* () {
    const { id, target, job, flags } = input;
    const controller = new AbortController();
    const stop = (): void => {
      controller.abort();
    };
    yield* Effect.sync(() => {
      process.on("SIGTERM", stop);
      process.on("SIGINT", stop);
    });
    const dashboard = createRemoteDashboard({
      url: target.url,
      token: target.token,
      cwd: job.payload.cwd,
      ...(flags.vcs === undefined ? {} : { vcs: flags.vcs }),
    });
    yield* orchestrateRepo({
      cwd: job.payload.cwd,
      taskFile: job.payload.taskFile,
      flags: { ...toOrchestrateFlags(flags), local: false },
      dashboard,
      orchestrationId: id,
      ...(job.payload.name === undefined ? {} : { name: job.payload.name }),
      signal: controller.signal,
    }).pipe(
      Effect.mapError(complain),
      Effect.ensuring(
        Effect.sync(() => {
          process.off("SIGTERM", stop);
          process.off("SIGINT", stop);
        }),
      ),
    );
  });
