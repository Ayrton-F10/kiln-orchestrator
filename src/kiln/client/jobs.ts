/**
 * The CLI's job operations: submit, read and abort over localhost HTTP, and
 * make sure a server is running to submit to.
 *
 * The server is started detached when none is live, so it outlives the CLI:
 * closing the terminal no longer stops the orchestration.
 */

import { HttpClientRequest } from "@effect/platform";
import type { HttpClient } from "@effect/platform";
import { Duration, Effect } from "effect";
import { spawn } from "node:child_process";
import { env } from "node:process";
import { z } from "zod";
import {
  probeServerHealth,
  readServerDiscovery,
} from "../server/discovery.js";
import type { ServerEntry } from "../server/discovery.js";
import type { SubmitJobRequest } from "../server/job-payload.js";
import { selfCommand } from "../server/job-worker-process.js";
import {
  decode,
  ensureOk,
  JobClientError,
  readJson,
  send,
} from "./jobs-http.js";
import type { JobsTarget } from "./jobs-http.js";

/** What a job submission returns. */
export interface JobSummary {
  readonly id: string;
  readonly status: string;
  readonly orchestrationId: string;
}

const summarySchema = z.object({
  id: z.string(),
  status: z.string(),
  orchestrationId: z.string(),
});

const remoteJobSchema = z.object({
  id: z.string(),
  status: z.string(),
  payload: z.object({
    cwd: z.string(),
    taskFile: z.string(),
    flags: z.record(z.string(), z.unknown()).default({}),
    name: z.string().optional(),
    orchestrationId: z.string(),
  }),
});

/** One job as the API reports it. */
export type RemoteJob = z.infer<typeof remoteJobSchema>;

const jobDetailSchema = z.object({ job: remoteJobSchema });

/**
 * The discovery entry of a server that answers its health probe. A stale entry
 * (a server that was killed) is not reused: a new one is started instead.
 */
const readEntry = (): Effect.Effect<ServerEntry | undefined, JobClientError> =>
  Effect.tryPromise({
    try: () => readServerDiscovery(probeServerHealth),
    catch: (cause) => new JobClientError({ message: String(cause) }),
  }).pipe(
    Effect.map((discovery) =>
      discovery.status === "live" ? discovery.server : undefined,
    ),
  );

const spawnDetachedServer = (input: {
  readonly cwd: string;
  readonly port?: number;
}): void => {
  const { command, args } = selfCommand([
    "serve",
    ...(input.port === undefined ? [] : ["--port", String(input.port)]),
  ]);
  const child = spawn(command, args, {
    cwd: input.cwd,
    env,
    detached: true,
    stdio: "ignore",
  });
  child.unref();
};

/** How many 200 ms polls to wait for a starting server. */
const SERVER_WAIT_POLLS = 100;

const waitForEntry = (
  remaining: number,
): Effect.Effect<ServerEntry, JobClientError> =>
  Effect.gen(function* () {
    const entry = yield* readEntry();
    if (entry !== undefined) {
      return entry;
    }
    if (remaining <= 0) {
      return yield* new JobClientError({
        message: "The Kiln server did not start in time.",
      });
    }
    yield* Effect.sleep(Duration.millis(200));
    return yield* waitForEntry(remaining - 1);
  });

/**
 * The running server's discovery entry, starting a detached `kiln serve` when
 * there is none. The server is a separate process group with its output
 * discarded, so it survives this CLI.
 */
export const ensureJobsServer = (input: {
  readonly cwd: string;
  readonly port?: number;
}): Effect.Effect<ServerEntry, JobClientError> =>
  Effect.gen(function* () {
    const entry = yield* readEntry();
    if (entry !== undefined) {
      return entry;
    }
    yield* Effect.try({
      try: () => {
        spawnDetachedServer(input);
      },
      catch: (cause) =>
        new JobClientError({
          message: `Could not start the Kiln server: ${
            cause instanceof Error ? cause.message : String(cause)
          }`,
        }),
    });
    return yield* waitForEntry(SERVER_WAIT_POLLS);
  });

/** Submit a job and return its id. */
export const submitJob = (
  target: JobsTarget,
  job: SubmitJobRequest,
): Effect.Effect<JobSummary, JobClientError, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const request = yield* HttpClientRequest.post(
      new URL("/api/jobs", target.url),
    ).pipe(
      HttpClientRequest.bodyJson(job),
      Effect.mapError(
        (cause) =>
          new JobClientError({
            message: `The job could not be encoded: ${cause.reason._tag}`,
          }),
      ),
    );
    const response = yield* send(target, request);
    const body = yield* readJson(yield* ensureOk(response));
    return yield* decode(summarySchema, body, "job response");
  });

/** Read one job by id. */
export const readJob = (
  target: JobsTarget,
  id: string,
): Effect.Effect<RemoteJob, JobClientError, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const response = yield* send(
      target,
      HttpClientRequest.get(new URL(`/api/jobs/${encodeURIComponent(id)}`, target.url)),
    );
    const body = yield* readJson(yield* ensureOk(response));
    const detail = yield* decode(jobDetailSchema, body, "job");
    return detail.job;
  });

/** Abort a job. A failure here is ignored: the request may race the exit. */
export const abortJob = (
  target: JobsTarget,
  id: string,
): Effect.Effect<void, never, HttpClient.HttpClient> =>
  send(
    target,
    HttpClientRequest.post(
      new URL(`/api/jobs/${encodeURIComponent(id)}/abort`, target.url),
    ),
  ).pipe(Effect.flatMap((response) => ensureOk(response)), Effect.ignore);
