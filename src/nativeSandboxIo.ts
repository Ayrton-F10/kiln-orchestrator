/**
 * Provider-agnostic helpers for the native sandbox providers (`bwrap()`,
 * `seatbelt()`): collecting a child process's output, and copying a file
 * between host paths. Each is purely a function of its inputs.
 */

import type {
  ChildProcess,
  ChildProcessWithoutNullStreams,
} from "node:child_process";
import { once } from "node:events";
import { dirname } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { BoundedTail } from "./boundedTail.js";
import { CopyError } from "./errors.js";

/** Collects a child's output: streamed line by line with a bounded tail, or whole. */
export const collectOutput = (
  proc: ChildProcessWithoutNullStreams,
  onLine: ((line: string) => void) | undefined,
  maxTailChars: number,
): (() => { stdout: string; stderr: string }) => {
  const streaming = onLine !== undefined;
  const stdout = streaming
    ? new BoundedTail(maxTailChars, "\n")
    : new BoundedTail(Infinity);
  const stderr = new BoundedTail(streaming ? maxTailChars : Infinity);
  if (onLine === undefined) {
    proc.stdout.on("data", (chunk: Buffer) => {
      stdout.push(chunk.toString());
    });
  } else {
    createInterface({ input: proc.stdout }).on("line", (line) => {
      stdout.push(line);
      onLine(line);
    });
  }
  proc.stderr.on("data", (chunk: Buffer) => {
    stderr.push(chunk.toString());
  });
  return () => ({ stdout: stdout.toString(), stderr: stderr.toString() });
};

/** Copies a file, creating the target's parent dirs. */
export const copyCreatingParents = (
  from: string,
  to: string,
): Effect.Effect<void, CopyError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(dirname(to), { recursive: true });
    yield* fs.copyFile(from, to);
  }).pipe(
    Effect.mapError(
      (e) =>
        new CopyError({
          message: `Couldn't copy ${from} to ${to}: ${e.message}`,
        }),
    ),
  );

/** How long stdio may take to drain after a process has exited. */
export const CLOSE_GRACE_MS = 2000;

/** Whether stdio closed on its own, or the grace expired first. */
export type CloseOutcome = "closed" | "abandoned";

/**
 * Resolve once a child has exited and its stdio has drained, or once the
 * {@link graceMs} drain window expires.
 *
 * A child can leave a descendant holding the write end of one of its stdio
 * pipes — an MCP server, a `gh` or `git` subprocess, a background shell. Node
 * then never emits `close`, even though the child itself has exited, so
 * `once(proc, "close")` waits forever; a phase that reported complete then
 * wedged the orchestration before the next one started (#86). On expiry the
 * parent's ends of the pipes are destroyed so a leaked write end cannot keep
 * the process alive either.
 */
export const waitForProcessClose = (
  proc: ChildProcess,
  graceMs: number = CLOSE_GRACE_MS,
): Promise<CloseOutcome> => {
  const closed = once(proc, "close").then(
    () => "closed" as const,
    () => "closed" as const,
  );
  const exited =
    proc.exitCode === null && proc.signalCode === null
      ? once(proc, "exit").then(
          () => undefined,
          () => undefined,
        )
      : Promise.resolve();
  const abandoned = exited
    .then(() => delay(graceMs, undefined, { ref: false }))
    .then(() => "abandoned" as const);
  return Promise.race([closed, abandoned]).then((outcome) => {
    if (outcome === "abandoned") {
      for (const stream of proc.stdio) {
        stream?.destroy();
      }
    }
    return outcome;
  });
};

/**
 * Resolve with a child's collected output once it has exited, even when a
 * descendant holds its stdout open. `output` is called after the wait, so it
 * sees every chunk the process wrote.
 */
export const waitForProcessResult = <T extends object>(
  proc: ChildProcess,
  output: () => T,
  onAbandoned?: () => void,
): Promise<T & { readonly exitCode: number }> => {
  const failure = once(proc, "error").then(([error]) => {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`exec failed: ${message}`);
  });
  return Promise.race([waitForProcessClose(proc), failure]).then((outcome) => {
    if (outcome === "abandoned") {
      onAbandoned?.();
    }
    return { ...output(), exitCode: proc.exitCode ?? 0 };
  });
};

/**
 * Wait for `promises` to settle, but never longer than `ms`. Waits are for
 * teardown, where a hung wait would wedge the next phase, so the deadline is
 * part of the contract rather than a failure.
 */
export const settleWithin = (
  promises: readonly Promise<unknown>[],
  ms: number,
): Promise<void> =>
  Promise.race([
    Promise.allSettled(promises),
    delay(ms, undefined, { ref: false }),
  ]).then(() => undefined);
