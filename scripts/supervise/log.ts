/**
 * The agent log, reduced to what a reader can act on.
 *
 * A failure is rarely at the end of the log: the error is somewhere above, and
 * the tail is the agent explaining what it thought it was doing. So the bundle
 * carries error windows with context, the tail, and the structured action
 * sequence, rather than one large wall of text.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { PersistedEvent, PersistedRun, Subject } from "./state.js";

const TAIL_LINES = 120;
const MAX_LOG_LINES = 6000;
const ERROR_CONTEXT = 2;
const MAX_ERROR_WINDOWS = 10;
const MAX_EVENTS = 30;

const ERROR_PATTERN =
  /\b(?:error|failed|failure|exception|cannot|can't|couldn't|exited with|traceback|TS\d{4}|ELIFECYCLE|ENOENT|EACCES|panic|stalled)\b/iu;

/** A log, reduced to the parts a reader needs. */
export interface LogEvidence {
  readonly path: string;
  readonly exists: boolean;
  readonly sourceRunId: string | undefined;
  readonly sourcePhase: string | undefined;
  readonly totalLines: number;
  readonly tail: readonly string[];
  readonly errorWindows: readonly string[];
  readonly events: readonly string[];
}

const linesOf = async (path: string): Promise<readonly string[] | undefined> => {
  try {
    const text = await readFile(path, "utf8");
    return text.split("\n");
  } catch {
    return undefined;
  }
};

const stampOf = (value: string | undefined): string => value ?? "";

/** The error windows, with a little context, merged and bounded. */
export const errorWindows = (lines: readonly string[]): readonly string[] => {
  const ranges: { start: number; end: number }[] = [];
  for (const [index, line] of lines.entries()) {
    if (!ERROR_PATTERN.test(line)) {
      continue;
    }
    const start = Math.max(0, index - ERROR_CONTEXT);
    const end = Math.min(lines.length - 1, index + ERROR_CONTEXT);
    const previous = ranges.at(-1);
    if (previous !== undefined && start <= previous.end + 1) {
      previous.end = Math.max(previous.end, end);
    } else {
      ranges.push({ start, end });
    }
    if (ranges.length >= MAX_ERROR_WINDOWS) {
      break;
    }
  }
  const result: string[] = [];
  for (const [index, range] of ranges.entries()) {
    if (index > 0) {
      result.push("…");
    }
    result.push(...lines.slice(range.start, range.end + 1));
  }
  return result;
};

/** The action sequence, from the structured stream events. */
export const renderedEvents = (
  events: readonly PersistedEvent[],
): readonly string[] => {
  const structured = events.filter(
    (event) => event.type === "text" || event.type === "toolCall",
  );
  return structured.slice(-MAX_EVENTS).map((event) =>
    event.type === "text"
      ? `text: ${(event.message ?? "").replaceAll(/\s+/gu, " ").slice(0, 220)}`
      : `tool: ${event.name ?? "?"}(${(event.formattedArgs ?? "").replaceAll(/\s+/gu, " ").slice(0, 180)})`,
  );
};

interface LoggedRun {
  readonly run: PersistedRun;
  readonly lines: readonly string[] | undefined;
}

const newestWithLog = (
  read: readonly LoggedRun[],
): LoggedRun | undefined =>
  read.reduce<LoggedRun | undefined>(
    (best, entry) => {
      if (entry.lines === undefined) {
        return best;
      }
      if (best === undefined) {
        return entry;
      }
      return stampOf(entry.run.startedAt) >= stampOf(best.run.startedAt)
        ? entry
        : best;
    },
    undefined,
  );

/** Read the subject's log, falling back to the last sibling that has one. */
export const readLog = async (
  root: string,
  subject: Subject,
  siblings: readonly PersistedRun[],
): Promise<LogEvidence> => {
  const candidates = [subject.run, ...siblings];
  const read = await Promise.all(
    candidates.map(async (run) => ({
      run,
      lines: await linesOf(
        join(root, ".sandcastle", "logs", `${run.runId}.log`),
      ),
    })),
  );
  const found = newestWithLog(read);
  if (found?.lines === undefined) {
    return {
      path: join(root, ".sandcastle", "logs", `${subject.run.runId}.log`),
      exists: false,
      sourceRunId: undefined,
      sourcePhase: undefined,
      totalLines: 0,
      tail: [],
      errorWindows: [],
      events: renderedEvents(subject.run.events ?? []),
    };
  }
  const recent = found.lines.slice(-MAX_LOG_LINES);
  return {
    path: join(root, ".sandcastle", "logs", `${found.run.runId}.log`),
    exists: true,
    sourceRunId: found.run.runId,
    sourcePhase: found.run.meta?.phase,
    totalLines: found.lines.length,
    tail: recent.slice(-TAIL_LINES),
    errorWindows: errorWindows(recent),
    events: renderedEvents(found.run.events ?? []),
  };
};
