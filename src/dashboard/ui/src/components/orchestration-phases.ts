/**
 * The phases of an orchestration, grouped by deliverable.
 *
 * A deliverable owns its phases: the implementer that wrote it, the reviewer
 * that judged it, the fixer that answered the review, and the integration
 * that landed it. Listing them under the deliverable answers "where is this
 * one?" without reading across five phase groups.
 */

import { icon } from "../dashboard-icons.js";
import { PHASE_LABEL } from "../group-runs.js";
import type {
  ChipStatus,
  OrchestrationGroupModel,
  PhaseChipModel,
  TaskRowModel,
} from "../group-runs.js";

export const statusLabels: Record<ChipStatus, string> = {
  queued: "Queued",
  running: "Running",
  completed: "Completed",
  failed: "Failed",
  aborted: "Aborted",
  blocked: "Blocked",
};

/** How a review ended, in words. */
export const reviewLabels = {
  approved: "Approved",
  "changes requested": "Changes requested",
  skipped: "Skipped · no diff",
  "not reviewed": "Not reviewed",
};

const escape = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** The last of the items that match, or none. */
export const lastMatching = <T>(
  items: readonly T[],
  matches: (item: T) => boolean,
): T | undefined => {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item !== undefined && matches(item)) {
      return item;
    }
  }
  return undefined;
};

/** A phase, as a link to its run when it has one. */
export const phaseLink = (
  phase: PhaseChipModel | undefined,
  label: string,
): string =>
  phase?.runId === undefined
    ? escape(label)
    : `<button type="button" data-run-id="${escape(phase.runId)}">${escape(label)}</button>`;

/** A status icon; a blocked phase has none. */
const statusIcon = (status: ChipStatus): string =>
  status === "blocked" ? "" : icon(status);

/** A deliverable that needs the reader's attention. */
export const taskNeedsAttention = (task: TaskRowModel): boolean =>
  task.blocked || task.status === "failed" || task.status === "aborted";

/** One phase row: its status, and a link to the run when there is one. */
const phaseRow = (chip: PhaseChipModel, label: string): string =>
  `<li class="phase ${chip.status}">${statusIcon(chip.status)}${phaseLink(chip, label)}</li>`;

/**
 * How a deliverable's integration stands, as a status and a label.
 *
 * The merger is one run for the whole orchestration, so a deliverable's
 * integration is not a phase of its own — but it is part of what the reader
 * is looking at, so it gets a row of its own.
 */
const integrationStatus = (
  task: TaskRowModel,
  merger: PhaseChipModel | undefined,
  group: OrchestrationGroupModel,
): { readonly label: string; readonly status: ChipStatus } => {
  if (task.outcome?.noChanges === true) {
    return { label: "No changes", status: "completed" };
  }
  if (merger?.status === "completed") {
    return { label: "Completed", status: "completed" };
  }
  if (task.status !== "completed") {
    return {
      label:
        taskNeedsAttention(task) || group.outcome !== undefined
          ? "Not integrated"
          : "Pending",
      status: "queued",
    };
  }
  const status = merger?.status ?? "queued";
  return { label: statusLabels[status], status };
};

/**
 * The line that says where a deliverable stands: the phase it is in while it
 * runs, and its outcome once it has finished.
 */
export const taskStatusLine = (task: TaskRowModel): string => {
  if (task.blocked) {
    return "Blocked";
  }
  if (task.status === "running") {
    const phase = lastMatching(
      task.chips,
      (chip) => chip.status === "running",
    );
    return phase === undefined
      ? statusLabels[task.status]
      : `${PHASE_LABEL[phase.phase]} · ${statusLabels[phase.status]}`;
  }
  if (task.status === "completed") {
    return task.outcome === undefined
      ? statusLabels[task.status]
      : `${statusLabels[task.status]} · ${reviewLabels[task.outcome.review]}`;
  }
  return statusLabels[task.status];
};

/**
 * A phase's row label: the phase and its status, and the outcome when the
 * phase had one of its own — an implementer that found the work already
 * done, say.
 */
const phaseLabel = (task: TaskRowModel, chip: PhaseChipModel): string => {
  if (chip.phase === "implementer" && task.outcome?.noChanges === true) {
    return "Implementer · Already present";
  }
  return `${PHASE_LABEL[chip.phase]} · ${statusLabels[chip.status]}`;
};

/**
 * A deliverable's phases, in phase order: the ones that ran, and the ones
 * still to come, greyed.
 */
export const taskPhaseList = (
  task: TaskRowModel,
  merger: PhaseChipModel | undefined,
  group: OrchestrationGroupModel,
): string => {
  const integration = integrationStatus(task, merger, group);
  const rows = [
    ...task.chips.map((chip) =>
      phaseRow(chip, phaseLabel(task, chip)),
    ),
    `<li class="phase ${integration.status}">${statusIcon(integration.status)}${phaseLink(merger, `Integration · ${integration.label}`)}</li>`,
  ].join("");
  return `<ul class="phases">${rows}</ul>`;
};

/** The orchestration's own phases: the planner and the merger. */
export const orchestrationPhases = (group: OrchestrationGroupModel): string => {
  const rows = group.globalChips
    .map((chip) =>
      phaseRow(chip, `${PHASE_LABEL[chip.phase]} · ${statusLabels[chip.status]}`),
    )
    .join("");
  return rows === "" ? "" : `<ul class="phases orchestration">${rows}</ul>`;
};
