/**
 * What the supervisor is allowed to know — assembled, not gathered.
 *
 * Reading files and models is the adapter's job; this module only turns the
 * subject and its log into the bounded bundle the prompt uses. That keeps the
 * bundle identical whether it came from a live orchestration or the offline
 * CLI, which is what makes a case comparable across runs.
 */

import type {
  Evidence,
  LogEvidence,
  PriorIncident,
  SupervisionInput,
} from "./types.js";

const RULES: readonly string[] = [
  "This fork keeps upstream-owned names and files; translate vocabulary at the edge, never rename upstream code.",
  "Tests live in tests/ and import the package by name, never from src/ by relative path.",
  "Lint is a ratchet: fix new violations, never add a disable comment or raise a baseline.",
  "Prefer Effect primitives over promises; fail with a tagged error, not a bare Error, inside an Effect closure.",
  "A deliverable's acceptance criteria are the definition of done; do not change its intent to make a check pass.",
];

const ERROR_PATTERN =
  /\b(?:error|failed|failure|exception|cannot|can't|couldn't|exited with|traceback|TS\d{4}|ELIFECYCLE|ENOENT|EACCES|panic|stalled)\b/iu;

const ERROR_CONTEXT = 2;
const MAX_ERROR_WINDOWS = 10;
const MAX_EVENTS = 30;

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
  events: SupervisionInput["run"]["events"],
): readonly string[] => {
  const structured = events.filter(
    (event) => event.type === "text" || event.type === "toolCall",
  );
  return structured
    .slice(-MAX_EVENTS)
    .map((event) =>
      event.type === "text"
        ? `text: ${(event.message ?? "").replaceAll(/\s+/gu, " ").slice(0, 220)}`
        : `tool: ${event.name ?? "?"}(${(event.formattedArgs ?? "").replaceAll(/\s+/gu, " ").slice(0, 180)})`,
    );
};

/** Assemble the bundle from the subject, its log and the cases already seen. */
export const buildEvidence = (
  input: SupervisionInput,
  log: LogEvidence,
  priorIncidents: readonly PriorIncident[],
): Evidence => ({
  root: input.root,
  orchestration: input.orchestration,
  run: {
    id: input.run.id,
    label: input.run.label,
    phase: input.run.phase,
    status: input.run.status,
    attempt: input.run.attempt,
    error: input.run.error,
    workspace: input.run.workspace,
  },
  task:
    input.task === undefined
      ? undefined
      : {
          key: input.task.key,
          title: input.task.title,
          body: input.task.body,
          branch: input.task.branch,
          acceptance: input.task.acceptance,
          dependsOn: input.task.dependsOn,
          blocked: input.task.blocked,
          outcome: input.task.outcome,
        },
  siblings: input.siblings.map((sibling) => ({
    phase: sibling.phase,
    status: sibling.status,
    error: sibling.error,
    feedback: undefined,
  })),
  log,
  priorIncidents,
  rules: RULES,
});
