/**
 * Reading the agent log, boundedly.
 *
 * The supervisor runs after the task's sandbox has already written the log to
 * the host, so the log is read here, not inside the sandbox. Only the tail,
 * the error windows and the structured actions travel to the model.
 */

import { FileSystem } from "@effect/platform";
import { Effect, Option } from "effect";
import { join } from "node:path";
import { errorWindows, renderedEvents } from "./evidence.js";
import type { LogEvidence, SupervisionRun } from "./types.js";

const TAIL_LINES = 120;
const MAX_LOG_LINES = 6000;

const linesOf = (
  path: string,
): Effect.Effect<readonly string[] | undefined, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(path).pipe(Effect.option);
    const value = Option.getOrUndefined(text);
    return value === undefined ? undefined : value.split("\n");
  });

const stampOf = (value: string | undefined): string => value ?? "";

interface LoggedRun {
  readonly run: SupervisionRun;
  readonly lines: readonly string[] | undefined;
}

const newestWithLog = (read: readonly LoggedRun[]): LoggedRun | undefined =>
  read.reduce<LoggedRun | undefined>((best, entry) => {
    if (entry.lines === undefined) {
      return best;
    }
    if (best === undefined) {
      return entry;
    }
    return stampOf(entry.run.startedAt) >= stampOf(best.run.startedAt)
      ? entry
      : best;
  }, undefined);

const logPath = (root: string, run: SupervisionRun | undefined): string =>
  join(
    root,
    ".sandcastle",
    "logs",
    `${(run?.id ?? "unknown").replaceAll(/[/\\:*?"<>|]/gu, "-")}.log`,
  );

const emptyLog = (
  root: string,
  run: SupervisionRun | undefined,
): LogEvidence => ({
  path: logPath(root, run),
  exists: false,
  sourceRunId: undefined,
  sourcePhase: undefined,
  totalLines: 0,
  tail: [],
  errorWindows: [],
  events: renderedEvents(run?.events ?? []),
});

/** Read the failed run's log, falling back to the last sibling that wrote one. */
export const readLog = (
  root: string,
  candidates: readonly SupervisionRun[],
): Effect.Effect<LogEvidence, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const read = yield* Effect.forEach(
      candidates,
      (run) =>
        linesOf(logPath(root, run)).pipe(
          Effect.map((lines) => ({ run, lines })),
        ),
      { concurrency: "unbounded" },
    );
    const found = newestWithLog(read);
    if (found?.lines === undefined) {
      return emptyLog(root, candidates[0]);
    }
    const recent = found.lines.slice(-MAX_LOG_LINES);
    return {
      path: logPath(root, found.run),
      exists: true,
      sourceRunId: found.run.id,
      sourcePhase: found.run.phase,
      totalLines: found.lines.length,
      tail: recent.slice(-TAIL_LINES),
      errorWindows: errorWindows(recent),
      events: renderedEvents(found.run.events),
    };
  });
