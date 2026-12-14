/**
 * The CLI half of job submission: send the orchestration to the daemon, follow
 * its events and report the outcome.
 *
 * `--local` keeps the in-process path; this module is only used when the local
 * server owns the run. The exit code matches the in-process path: success
 * returns, a failed or dead-lettered job fails the command.
 */

import type { FileSystem, HttpClient } from "@effect/platform";
import { Effect } from "effect";
import { Display } from "../display/Display.js";
import type { DisplayService } from "../display/Display.js";
import { orchestrateRepo } from "../../OrchestrateService.js";
import { validateOrchestrationState } from "../../OrchestrateServicePrepare.js";
import type {
  OrchestrateError,
  OrchestrateFlags,
} from "../../orchestrate/index.js";
import type { JobFlags } from "../server/job-payload.js";
import { abortJob, ensureJobsServer, submitJob } from "./jobs.js";
import { followJob } from "./jobs-follow.js";
import type { JobEvent } from "./jobs-follow.js";
import { JobClientError } from "./jobs-http.js";

/** The flags a job carries: everything but the CLI-only port and local mode. */
const jobFlags = (flags: OrchestrateFlags): JobFlags => {
  const { local: _local, port: _port, ...rest } = flags;
  return rest;
};

const describe = (event: JobEvent): string | undefined => {
  const { error } = event.data;
  const suffix = typeof error === "string" ? `: ${error}` : "";
  switch (event.type) {
    case "job_started": {
      return "Job started.";
    }
    case "job_succeeded": {
      return "Job succeeded.";
    }
    case "job_failed": {
      return `Job failed${suffix}`;
    }
    case "job_interrupted": {
      return `Job interrupted${suffix}`;
    }
    case "job_cancelled": {
      return "Job cancelled.";
    }
    case "job_abort_requested": {
      return "Aborting the job...";
    }
    default: {
      return undefined;
    }
  }
};

const printEvent =
  (display: DisplayService) =>
  (event: JobEvent): Effect.Effect<void> => {
    const message = describe(event);
    if (message === undefined) {
      return Effect.void;
    }
    const severity = event.type === "job_failed" ? "error" : "info";
    return display.status(message, severity);
  };

/** Submit an orchestration to the daemon and wait for it. */
export const runSubmittedOrchestration = (input: {
  readonly cwd: string;
  readonly taskFile: string;
  readonly flags: OrchestrateFlags;
}): Effect.Effect<void, JobClientError, Display | HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const display = yield* Display;
    const entry = yield* ensureJobsServer({
      cwd: input.cwd,
      ...(input.flags.port === undefined ? {} : { port: input.flags.port }),
    });
    const target = { url: entry.url, token: entry.token };
    const summary = yield* submitJob(target, {
      cwd: input.cwd,
      taskFile: input.taskFile,
      flags: jobFlags(input.flags),
    });
    yield* display.status(
      `Job ${summary.id} submitted; following ${entry.url}`,
      "info",
    );
    const end = yield* followJob(target, summary.id, printEvent(display)).pipe(
      // Ctrl-C aborts the job, as it does in the in-process path.
      Effect.onInterrupt(() => abortJob(target, summary.id)),
    );
    if (end.status !== "succeeded") {
      return yield* new JobClientError({
        message:
          end.error ??
          (end.status === "cancelled"
            ? "The job was cancelled."
            : `The job ${end.status}.`),
      });
    }
  });

/**
 * Run `kiln orchestrate`: in process with `--local` (or `KILN_LOCAL=1`), on the
 * local server otherwise. The server path returns once the job is terminal, so
 * closing the CLI no longer stops it.
 */
export const runOrchestrationCommand = (input: {
  readonly taskFile: string;
  readonly flags: OrchestrateFlags;
  readonly local: boolean;
}): Effect.Effect<
  void,
  JobClientError | OrchestrateError,
  Display | FileSystem.FileSystem | HttpClient.HttpClient
> =>
  Effect.gen(function* () {
    if (input.local) {
      return yield* orchestrateRepo({
        cwd: process.cwd(),
        taskFile: input.taskFile,
        flags: { ...input.flags, local: true },
      });
    }
    // Reject a launch that cannot start before writing a job or spawning a
    // daemon, with the same message the in-process path gives.
    yield* validateOrchestrationState({
      cwd: process.cwd(),
      flags: input.flags,
    });
    return yield* runSubmittedOrchestration({
      cwd: process.cwd(),
      taskFile: input.taskFile,
      flags: input.flags,
    });
  });
