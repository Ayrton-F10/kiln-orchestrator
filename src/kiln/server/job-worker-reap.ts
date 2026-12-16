/**
 * Stop a worker left running by a daemon that died.
 *
 * A worker is a detached process-group leader, so it survives the daemon that
 * spawned it. The lease records the group, and recovery must signal it: if the
 * old orchestration keeps writing, the new daemon has already settled its job
 * and freed the workspace for another one.
 *
 * Only a group whose command line still names this CLI, the `jobs work`
 * subcommand and the job is signalled, so a recycled pid cannot take down an
 * unrelated process. Verification reads `/proc` on Linux and asks `ps`
 * elsewhere; a host without either simply does not reap.
 */

/* oxlint-disable node/no-sync -- recovery inspects /proc and signals a process group synchronously, before the daemon serves (allowlisted in scripts/lint-ratchet-config.ts). */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import type { LeaseRecord } from "./job-types.js";

const commandLineFromProc = (pid: number): string | undefined => {
  try {
    return readFileSync(`/proc/${String(pid)}/cmdline`, "utf8");
  } catch {
    return undefined;
  }
};

const commandLineFromPs = (pid: number): string | undefined => {
  try {
    return execFileSync("ps", ["-p", String(pid), "-o", "command="], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return undefined;
  }
};

const commandLineFromWindows = (pid: number): string | undefined => {
  try {
    return execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `(Get-CimInstance Win32_Process -Filter "ProcessId = ${String(pid)}").CommandLine`,
      ],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
      },
    );
  } catch {
    return undefined;
  }
};

const commandLineOf = (pid: number): string | undefined => {
  const proc = commandLineFromProc(pid);
  if (proc !== undefined) {
    return proc;
  }
  return process.platform === "win32"
    ? commandLineFromWindows(pid)
    : commandLineFromPs(pid);
};

const tokensOf = (command: string): readonly string[] =>
  command.includes("\0") ? command.split("\0") : command.split(/\s+/u);

const isJobWorker = (pid: number, jobId: string): boolean => {
  const command = commandLineOf(pid);
  if (command === undefined) {
    return false;
  }
  const args = tokensOf(command);
  const jobs = args.indexOf("jobs");
  return jobs !== -1 && args[jobs + 1] === "work" && args.includes(jobId);
};

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Whether a pid has exited, including a zombie the test's parent still holds. */
const isGone = (pid: number): boolean => {
  if (!isAlive(pid)) {
    return true;
  }
  try {
    // A detached worker reparented to init is reaped; one whose parent is still
    // alive lingers as a zombie, which still answers signal 0.
    return /^\d+ \(.*\) Z /u.test(
      readFileSync(`/proc/${String(pid)}/stat`, "utf8"),
    );
  } catch {
    return false;
  }
};

/** Block the thread briefly; recovery runs before the daemon serves. */
const pause = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

/** How often a reap poll asks whether the worker exited. */
const POLL_MS = 50;

/** Wait for a process to exit, up to `graceMs`. */
const waitForExit = (pid: number, graceMs: number): boolean => {
  const attempts = Math.max(1, Math.ceil(graceMs / POLL_MS));
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (isGone(pid)) {
      return true;
    }
    pause(POLL_MS);
  }
  return isGone(pid);
};

const signalGroup = (pgid: number, signal: NodeJS.Signals): void => {
  try {
    process.kill(-pgid, signal);
  } catch {
    try {
      process.kill(pgid, signal);
    } catch {
      // The group is already gone.
    }
  }
};

/** Whether any process remains in a group, including a zombie leader. */
const groupAlive = (pgid: number): boolean => {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * Signal the worker group named by a lease, giving it `graceMs` to exit from
 * SIGTERM before forcing it. Returns whether a worker was found and signalled.
 * A lease from another host is left alone: its pid says nothing here.
 */
export const reapLeaseWorker = (
  lease: LeaseRecord,
  graceMs = 3000,
): boolean => {
  const { pgid } = lease.owner;
  if (lease.owner.host !== hostname() || pgid === undefined) {
    return false;
  }
  if (!isJobWorker(pgid, lease.jobId)) {
    return false;
  }
  signalGroup(pgid, "SIGTERM");
  const exited = waitForExit(pgid, graceMs);
  // Once the leader is gone, anything left in its group is a straggler (the
  // sandbox it started, say); force it. When the leader survived the grace, the
  // whole group is forced.
  if (!exited || groupAlive(pgid)) {
    signalGroup(pgid, "SIGKILL");
  }
  return true;
};
