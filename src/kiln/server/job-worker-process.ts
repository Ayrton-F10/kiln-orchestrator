/**
 * Start a job's worker as its own process group.
 *
 * The worker is this same CLI, re-executed with the current Node flags and the
 * hidden `jobs work` subcommand, so it runs the same bundled or source entry
 * the daemon did. `detached` puts it in a new process group: abort signals the
 * whole group, which is what stops the sandbox the orchestration started, not
 * just the worker.
 */

import { spawn } from "node:child_process";
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { join } from "node:path";
import type { StoredJob } from "./job-types.js";
import type {
  JobWorker,
  JobWorkerExit,
  JobWorkerSpawner,
} from "./job-service-types.js";

/** Where a workspace's worker logs live. */
export const workerLogDirectory = (workspace: string): string =>
  join(workspace, ".sandcastle", "logs");

/** Options for the daemon's worker spawner. */
export interface WorkerSpawnerOptions {
  /** Workspace root, home of `.sandcastle/logs`. */
  readonly workspace: string;
}

/** The command that re-enters this CLI with extra arguments. */
export const selfCommand = (
  args: readonly string[],
): { readonly command: string; readonly args: string[] } => {
  const [, entry] = process.argv;
  if (entry === undefined || entry === "") {
    throw new Error(
      "Cannot start a job worker: the CLI entry point is unknown.",
    );
  }
  return {
    command: process.execPath,
    args: [...process.execArgv, entry, ...args],
  };
};

const workerHandle = (child: ReturnType<typeof spawn>): JobWorker["handle"] => {
  // `once` rejects when the child cannot be spawned at all; a worker that never
  // ran is reported as an unknown exit, which settles the job as failed.
  const exited = once(child, "exit").then(
    (args: unknown[]) => {
      const [code, signal] = args;
      return {
        code: typeof code === "number" ? code : null,
        signal: typeof signal === "string" ? signal : null,
      } satisfies JobWorkerExit;
    },
    () => ({ code: null, signal: null }) satisfies JobWorkerExit,
  );
  const kill = (signal: NodeJS.Signals): void => {
    if (child.pid === undefined) {
      return;
    }
    try {
      // The group id is the worker's pid because it is a group leader.
      process.kill(-child.pid, signal);
    } catch {
      child.kill(signal);
    }
  };
  return { pid: child.pid, exited, kill };
};

const spawnWorker = (workspace: string, job: StoredJob): JobWorker => {
  const { command, args } = selfCommand(["jobs", "work", "--id", job.id]);
  const child = spawn(command, args, {
    cwd: job.payload.cwd,
    env: process.env,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const logFile = join(workerLogDirectory(workspace), `job-${job.id}.log`);
  const log = createWriteStream(logFile, { flags: "a" });
  log.on("error", () => undefined);
  child.stdout?.pipe(log);
  child.stderr?.pipe(log);
  child.once("exit", () => {
    log.end();
  });
  return { handle: workerHandle(child), logFile };
};

/** Build the spawner the daemon uses for real jobs. */
export const createJobWorkerSpawner = (
  options: WorkerSpawnerOptions,
): JobWorkerSpawner => ({
  spawn: (job) => spawnWorker(options.workspace, job),
});
