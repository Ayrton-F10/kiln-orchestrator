// Runs the commands behind the lint ratchet. The ratchet works in both a Git
// checkout and a Jujutsu workspace, so callers can choose the working directory.

import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { CollectorFailureError } from "./lint-ratchet-failure.ts";

export const ROOT = path.resolve(import.meta.dirname, "..");
const MAX_BUFFER = 256 * 1024 * 1024;

interface Command {
  readonly cwd: string;
  readonly bin: string;
  readonly args: readonly string[];
}

/**
 * Runs a command in `cwd` and resolves its stdout whatever its exit code:
 * oxlint and the Effect language service both exit non-zero when they find
 * something. Rejects with a CollectorFailure only when the command printed
 * nothing to stdout.
 */
const runCommand: (command: Command) => Promise<string> = promisify(
  (
    command: Command,
    callback: (error: Error | null, stdout: string) => void,
  ): void => {
    execFile(
      command.bin,
      command.args,
      { cwd: command.cwd, maxBuffer: MAX_BUFFER },
      (error, stdout, stderr) => {
        if (error !== null && stdout === "") {
          callback(
            new CollectorFailureError({
              bin: command.bin,
              args: command.args,
              stderr,
              node: process.versions.node,
            }),
            "",
          );
          return;
        }
        callback(null, stdout);
      },
    );
  },
);

/** Runs a command in `cwd`. */
export const runIn = async (
  cwd: string,
  bin: string,
  args: readonly string[],
): Promise<string> => runCommand({ cwd, bin, args });

/** Runs a command in the repository root. */
export const run = async (
  bin: string,
  args: readonly string[],
): Promise<string> => runIn(ROOT, bin, args);
