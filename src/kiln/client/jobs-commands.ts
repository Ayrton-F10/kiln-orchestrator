/**
 * The `kiln jobs` commands: list, watch, abort, rerun and retry jobs on the
 * local server.
 *
 * The server owns the run, so these commands only talk to it over localhost.
 * `watch` follows the job's SSE stream and exits non-zero unless it succeeds,
 * matching the exit code `kiln orchestrate` reports.
 */

import type { HttpClient } from "@effect/platform";
import { Effect } from "effect";
import { Display } from "../display/Display.js";
import type { DisplayService } from "../display/DisplayService.js";
import { actOnJob, ensureJobsServer, listJobs, readJob } from "./jobs.js";
import type { RemoteJob } from "./jobs.js";
import { followJob } from "./jobs-follow.js";
import type { JobEvent } from "./jobs-follow.js";
import { JobClientError } from "./jobs-http.js";

const isTerminal = (status: string): boolean =>
  status === "succeeded" ||
  status === "failed" ||
  status === "cancelled" ||
  status === "dead_letter";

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
    case "job_timeout": {
      return "The job exceeded its wall-clock bound; stopping it.";
    }
    case "job_retry_scheduled": {
      const next = event.data["nextAttempt"];
      return typeof next === "number"
        ? `Job failed; retrying as attempt ${String(next)}.`
        : `Job failed; retrying.${suffix}`;
    }
    case "job_dead_lettered": {
      return `Job dead-lettered${suffix}`;
    }
    default: {
      return undefined;
    }
  }
};

const PAST: Readonly<Record<"abort" | "rerun" | "retry", string>> = {
  abort: "Abort requested",
  rerun: "Rerun submitted",
  retry: "Retry started",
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

/** The fields a job list shows, one row per job. */
const row = (job: RemoteJob): string =>
  [
    job.id,
    job.status.padEnd(11),
    (job.payload.name ?? job.payload.taskFile).padEnd(32),
    job.createdAt,
  ].join("  ");

/** Machine-readable job list, formatted outside the Effect so the CLI can pipe it. */
const jobsJson = (jobs: readonly RemoteJob[]): string =>
  JSON.stringify(jobs, null, 2);

/** `kiln jobs list`: the most recent jobs on the local server. */
export const runJobsList = (input: {
  readonly limit: number;
  readonly json: boolean;
}): Effect.Effect<void, JobClientError, Display | HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const display = yield* Display;
    const entry = yield* ensureJobsServer({ cwd: process.cwd() });
    const target = { url: entry.url, token: entry.token };
    const jobs = yield* listJobs(target, input.limit);
    if (input.json) {
      // Machine-readable output must be plain stdout, not the display's
      // decorated lines.
      yield* Effect.sync(() => {
        process.stdout.write(`${jobsJson(jobs)}\n`);
      });
      return;
    }
    if (jobs.length === 0) {
      yield* display.status("No jobs.", "info");
      return;
    }
    yield* display.text(
      "ID                                    STATUS       NAME/TASK                         CREATED",
    );
    for (const job of jobs) {
      yield* display.text(row(job));
    }
  });

/** `kiln jobs watch [id]`: follow one job until it settles. */
export const runJobsWatch = (input: {
  readonly id: string | undefined;
}): Effect.Effect<void, JobClientError, Display | HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const display = yield* Display;
    const entry = yield* ensureJobsServer({ cwd: process.cwd() });
    const target = { url: entry.url, token: entry.token };
    const id = input.id ?? (yield* newestWatchable(target));
    if (id === undefined) {
      yield* display.status("There is no job to watch.", "info");
      return;
    }
    const job = yield* readJob(target, id);
    yield* display.status(`Watching job ${id} (${job.status}).`, "info");
    const end = yield* followJob(target, id, printEvent(display));
    if (end.status !== "succeeded") {
      return yield* new JobClientError({
        message:
          end.error ??
          (end.status === "cancelled"
            ? "The job was cancelled."
            : `The job ${end.status}.`),
      });
    }
    yield* display.status("Job succeeded.", "info");
  });

/** The newest job that is still running, or the newest job at all. */
const newestWatchable = (target: {
  readonly url: string;
  readonly token: string;
}): Effect.Effect<string | undefined, JobClientError, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const jobs = yield* listJobs(target, 50);
    return (jobs.find((job) => !isTerminal(job.status)) ?? jobs[0])?.id;
  });

/** `kiln jobs abort|rerun|retry <id>`. */
export const runJobsAction = (input: {
  readonly action: "abort" | "rerun" | "retry";
  readonly id: string;
}): Effect.Effect<void, JobClientError, Display | HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const display = yield* Display;
    const entry = yield* ensureJobsServer({ cwd: process.cwd() });
    const target = { url: entry.url, token: entry.token };
    const summary = yield* actOnJob(target, input.id, input.action);
    const past = PAST[input.action];
    yield* display.status(
      `${past} for job ${input.id}; job ${summary.id} is ${summary.status}.`,
      "info",
    );
  });
