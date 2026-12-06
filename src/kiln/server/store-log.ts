import type { FileSystem } from "@effect/platform";
import { Clock, DateTime, Effect } from "effect";
import { describeCause, StoreError } from "./errors.js";
import { parseEventLine } from "./store-events.js";
import { readTextIfExists, writeAtomic } from "./store-io.js";
import { eventsPath } from "./store-paths.js";
import type { StoreEvent } from "./store-types.js";

/** Complete log lines after partial-tail repair, plus an informational error. */
export interface LogLines {
  /** The complete lines, in append order. A torn final line is removed. */
  readonly lines: string[];
  /** Set when a torn final line was discarded, so the dashboard can warn. */
  readonly stateError: string | undefined;
}

/** The events decoded from a log tail, up to the first unreadable line. */
export interface DecodedLog {
  /** The events decoded before the first unreadable line. */
  readonly events: StoreEvent[];
  /** Complete lines decoded before the first unreadable one. */
  readonly consumed: number;
  /** Set when a line could not be read; replay stops there. */
  readonly stateError: string | undefined;
}

/**
 * Read the event log's complete lines, truncating a torn final line rather
 * than failing. A torn line is a crashed append, not corruption, so the good
 * prefix is kept and the store stays writable.
 */
export const readLogLines = (
  fs: FileSystem.FileSystem,
  directory: string,
): Effect.Effect<LogLines, StoreError> =>
  Effect.gen(function* () {
    const path = eventsPath(directory);
    const text = yield* readTextIfExists(fs, path);
    if (text === undefined) {
      return { lines: [], stateError: undefined };
    }
    const parts = text.split("\n");
    const last = parts.at(-1);
    const partial = last !== undefined && last !== "";
    parts.pop();
    if (partial) {
      const complete = parts.length === 0 ? "" : `${parts.join("\n")}\n`;
      yield* writeAtomic(fs, path, complete);
    }
    return {
      lines: parts.filter((line) => line !== ""),
      stateError: partial ? "A partial final event was discarded." : undefined,
    };
  });

/**
 * Decode a log tail, stopping at the first complete line that cannot be read.
 * The lines after it are not decoded: replay refuses to advance past corruption
 * instead of silently dropping the event and applying later ones.
 */
export const decodeLogEvents = (lines: readonly string[]): DecodedLog => {
  const events: StoreEvent[] = [];
  for (const [index, line] of lines.entries()) {
    try {
      events.push(parseEventLine(line));
    } catch (error) {
      return {
        events,
        consumed: index,
        stateError: `An event in the log could not be read (${describeCause(error)}). The log was preserved and replay stopped at that line; later events were not applied.`,
      };
    }
  }
  return { events, consumed: lines.length, stateError: undefined };
};

/** Move the whole event log aside as `events.corrupt-<stamp>.jsonl`. */
export const quarantineLog = (
  fs: FileSystem.FileSystem,
  directory: string,
): Effect.Effect<string, StoreError> =>
  Effect.gen(function* () {
    const path = eventsPath(directory);
    const millis = yield* Clock.currentTimeMillis;
    const stamp = DateTime.formatIso(DateTime.unsafeMake(millis)).replaceAll(
      /[:.]/gu,
      "-",
    );
    const destination = path.replace(
      /events\.jsonl$/u,
      `events.corrupt-${stamp}.jsonl`,
    );
    yield* fs
      .rename(path, destination)
      .pipe(
        Effect.mapError(
          (cause) =>
            new StoreError({
              message: describeCause(cause),
              operation: "quarantine",
              path,
            }),
        ),
      );
    return destination;
  });
