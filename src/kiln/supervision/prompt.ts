/**
 * The supervisor's prompt: task + current state + log, and a strict contract.
 *
 * The contract matters as much as the evidence. A supervisor that answers in
 * prose cannot be acted on, and one that answers freely will invent a cause
 * the evidence does not support. So the output is a single JSON block, and
 * every claim has to point at a line in the bundle.
 */

import type { Evidence } from "./types.js";

/** The whole prompt is capped, so a long log can never crowd out the contract. */
export const MAX_PROMPT_CHARS = 48_000;

const ROLE = `You are the supervisor of an automated coding orchestration. A deliverable failed. The worker that failed cannot see why: its turn is over and it was never told what went wrong. Your job is to read the evidence and decide what should happen next.

You have no repository, no tools, and no ability to change files. The evidence below is complete. Do not speculate beyond it: if the evidence is thin, say so and lower your confidence.`;

const CLASSES = `## How to classify

- **deliverable** — the work itself is wrong or incomplete: a check failed, review rejected it, the agent misunderstood a requirement, or it stopped part-way with usable work in the workspace. A fresh agent with precise instructions can finish it.
- **harness** — Kiln or its orchestration is at fault: a phase stalled, a sandbox or pipe never closed, a phase transition never advanced, an integration deadlocked. No instruction to the worker can fix this; the run must stand down and the case must be filed.
- **environment** — the host is the cause: a missing binary, no disk space, an expired credential, an unavailable model, a sandbox that could not start. Report the remedy; do not retry blindly.
- **ambiguous** — the evidence does not distinguish the above. Say what would distinguish it.`;

const CONTRACT = `## Reply contract

Reply with exactly one \`<supervision>\` block containing JSON, and nothing after it:

<supervision>
{
  "class": "deliverable" | "harness" | "environment" | "ambiguous",
  "confidence": "high" | "medium" | "low",
  "diagnosis": "one paragraph: what failed and why",
  "evidence": ["a short quote or line reference from the bundle", "..."],
  "resumeInstructions": "for deliverable: exactly what the next agent must do differently, naming files and the behaviour to verify. Omit otherwise.",
  "incident": { "title": "short case title", "body": "what happened, for the tracker" },
  "recommendation": "resume" | "stand-down" | "file"
}
</supervision>

Rules:

- \`resumeInstructions\` is pasted into the next worker's brief. Make it imperative, specific, and short: what is wrong, where, what to change, and how to prove it. Never tell it to "try again" or to redo work that already passed.
- \`evidence\` must quote this bundle. If you cannot point at a line, do not claim it.
- Recommend \`resume\` only for the deliverable class. A harness or environment failure must \`stand-down\` (and \`file\` when it is new).
- Do not propose changing the deliverable's acceptance criteria, disabling checks, or editing tests to make a failure disappear.`;

const truncate = (text: string, limit: number): string =>
  text.length <= limit
    ? text
    : `${text.slice(0, limit)}\n\n[…truncated to keep the bundle within its budget]`;

const bullets = (items: readonly string[], empty: string): string =>
  items.length === 0 ? empty : items.map((item) => `- ${item}`).join("\n");

const firstLine = (text: string): string => {
  const line = text.split("\n").find((part) => part.trim() !== "");
  return line?.trim().slice(0, 240) ?? "";
};

const renderTask = (evidence: Evidence): string => {
  const { task } = evidence;
  if (task === undefined) {
    return "## Task\n\nThe plan for this run has no entry for the failed deliverable.";
  }
  return `## Task

- key: ${task.key}
- title: ${task.title}
- branch: ${task.branch}
- blocked: ${String(task.blocked)}
- depends on: ${task.dependsOn.join(", ") || "nothing"}

### Brief

${truncate(task.body, 9000)}

### Acceptance criteria

${bullets(task.acceptance, "_None recorded._")}`;
};

const renderState = (evidence: Evidence): string => {
  const { run, orchestration, task } = evidence;
  const outcome = task?.outcome;
  return `## Current state

- orchestration: ${orchestration.name ?? "?"} (${orchestration.id ?? "?"})
- issue: ${orchestration.issueRef ?? "none"}
- orchestration outcome: ${orchestration.outcome ?? "still open"}
- phase: ${run.phase ?? "?"}
- run: ${run.label} (${run.id}), status ${run.status}, iteration ${run.attempt}
- workspace: ${run.workspace ?? "not recorded"}
- run error: ${run.error ?? "none"}
- deliverable outcome: ${outcome?.status ?? "unknown"}; review: ${outcome?.review ?? "n/a"}

### This deliverable's phases

${bullets(
  evidence.siblings.map(
    (sibling) =>
      `${sibling.phase ?? "?"}: ${sibling.status}${
        sibling.error === undefined ? "" : ` — ${firstLine(sibling.error)}`
      }${sibling.feedback === undefined ? "" : ` — feedback: ${firstLine(sibling.feedback)}`}`,
  ),
  "_No other phase runs recorded._",
)}

### What review said

${truncate(outcome?.detail ?? "_No review detail recorded._", 6000)}`;
};

const renderLog = (evidence: Evidence): string => {
  const { log } = evidence;
  if (!log.exists) {
    return `## Log

_No log file at \`${log.path}\`. The run may have failed before it started, or logging was off._`;
  }
  const source =
    log.sourceRunId === evidence.run.id
      ? "the failed run"
      : `run ${log.sourceRunId ?? "?"} (${log.sourcePhase ?? "?"}), read because the failed phase wrote no log`;
  return `## Log

Source: ${source}, ${log.totalLines} lines.

### Error windows

\`\`\`
${log.errorWindows.join("\n")}
\`\`\`

### Tail

\`\`\`
${log.tail.join("\n")}
\`\`\`

### Recent actions

${bullets(log.events, "_No structured events recorded._")}`;
};

const renderPrior = (evidence: Evidence): string => {
  if (evidence.priorIncidents.length === 0) {
    return "## Prior cases\n\n_None recorded. This is a new case._";
  }
  return `## Prior cases

${evidence.priorIncidents
  .map(
    (incident) =>
      `- \`${incident.fingerprint}\` — ${incident.title}${
        incident.class === undefined ? "" : ` (${incident.class})`
      }${incident.occurrences === undefined ? "" : `, seen ${incident.occurrences}×`}${
        incident.resolution === undefined
          ? ""
          : `\n  resolution: ${incident.resolution}`
      }`,
  )
  .join("\n")}`;
};

/** Build the complete prompt, keeping the contract and evidence inside budget. */
export const buildPrompt = (evidence: Evidence): string => {
  const before = [
    ROLE,
    renderTask(evidence),
    renderState(evidence),
    renderPrior(evidence),
    `## Rules\n\n${bullets(evidence.rules, "_None._")}`,
  ].join("\n\n");
  const after = [CLASSES, CONTRACT].join("\n\n");
  const budget = Math.max(
    6000,
    MAX_PROMPT_CHARS - before.length - after.length,
  );
  return [before, truncate(renderLog(evidence), budget), after].join("\n\n");
};
