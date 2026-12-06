import { statusBadge } from "../dashboard-icons.js";
import { formatRunDate } from "../format-run-time.js";
import type {
  OrchestrationGroupModel,
  PhaseChipModel,
  TaskRowModel,
} from "../group-runs.js";
import {
  lastMatching,
  orchestrationPhases,
  phaseLink,
  taskNeedsAttention,
  taskPhaseList,
  taskStatusLine,
} from "./orchestration-phases.js";
import {
  diagnosticSummary,
  orchestrationTitle,
} from "../orchestration-presentation.js";

export { taskNeedsAttention } from "./orchestration-phases.js";

const escape = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const latestPhase = (task: TaskRowModel): PhaseChipModel | undefined =>
  task.chips.find(
    (chip) => chip.status === "failed" || chip.status === "aborted",
  ) ?? lastMatching(task.chips, (chip) => chip.runId !== undefined);
const blockedDependency = (
  task: TaskRowModel,
  group: OrchestrationGroupModel,
): TaskRowModel | undefined =>
  task.blocked
    ? group.tasks.find(
        (item) => task.dependsOn.includes(item.key) && taskNeedsAttention(item),
      )
    : undefined;

const attentionReason = (
  task: TaskRowModel,
  dependency: TaskRowModel | undefined,
  relevant: PhaseChipModel | undefined,
): string => {
  if (dependency !== undefined) {
    return `Blocked by ${dependency.title}.`;
  }
  return (
    task.outcome?.detail ??
    relevant?.error ??
    (task.blocked ? "A dependency failed." : "")
  );
};

const taskRowHead = (task: TaskRowModel, attention: boolean): string =>
  `<article class="task${attention ? " needs-attention" : ""}">
    <div>
      <h4>${escape(task.title)}</h4>
      <p class="task-status${attention ? " attention" : ""}">${escape(taskStatusLine(task))}</p>
    </div>`;

const taskRowNote = (
  reason: string,
  relevant: PhaseChipModel | undefined,
): string =>
  `<p class="note attention"><span>${escape(diagnosticSummary(reason) || "This deliverable needs attention.")}</span>
      ${relevant?.runId === undefined ? "" : phaseLink(relevant, `Open ${relevant.label.toLowerCase()}`)}</p>`;

const taskBrief = (task: TaskRowModel): string =>
  task.body.trim() === ""
    ? ""
    : `<details class="task-brief" data-brief="${escape(task.key)}"><summary>Task brief</summary><p>${escape(task.body)}</p></details>`;

/**
 * One deliverable: its headline, and its phases — the ones that ran, and the
 * ones still to come, greyed. The phases belong to the deliverable, so they
 * are listed under it rather than under a phase of their own.
 */
export const taskRow = (
  task: TaskRowModel,
  group: OrchestrationGroupModel,
  merger: PhaseChipModel | undefined,
): string => {
  const attention = taskNeedsAttention(task);
  const dependency = blockedDependency(task, group);
  const relevant = latestPhase(dependency ?? task);
  const reason = attentionReason(task, dependency, relevant);
  return `${taskRowHead(task, attention)}
    ${taskPhaseList(task, merger, group)}
    ${attention ? taskRowNote(reason, relevant) : ""}
    ${taskBrief(task)}
  </article>`;
};

export const preserveDisclosure = (
  container: Element,
  markup: string,
  attribute: string,
): void => {
  const open = new Map(
    [
      ...container.querySelectorAll<HTMLDetailsElement>(
        `details[${attribute}]`,
      ),
    ].map((item) => [item.getAttribute(attribute), item.open]),
  );
  container.innerHTML = markup;
  for (const item of container.querySelectorAll<HTMLDetailsElement>(
    `details[${attribute}]`,
  )) {
    item.open = open.get(item.getAttribute(attribute)) ?? item.open;
  }
};

export const titleMarkup = (group: OrchestrationGroupModel): string => {
  const displayId =
    group.displayId === undefined
      ? ""
      : `<code class="display-id">${escape(group.displayId)}</code> `;
  const archived =
    group.history?.archived === true
      ? '<span class="archived-label">Archived</span>'
      : "";
  return `<h2>${displayId}${escape(orchestrationTitle(group.name, group.tasks))}</h2>
      <div class="title-state">${archived}
        ${statusBadge(group.status)}
      </div>`;
};

export const headMarkup = (
  group: OrchestrationGroupModel,
  tasks: readonly TaskRowModel[],
): string => {
  const completed = tasks.filter((task) => task.status === "completed").length;
  const planner = group.globalChips.find((chip) => chip.phase === "planner");
  const merger = group.globalChips.find((chip) => chip.phase === "merger");
  const reason = group.outcome?.detail ?? planner?.error ?? merger?.error ?? "";
  const progress =
    tasks.length === 0
      ? ""
      : `<progress aria-label="Deliverables completed" value="${completed}" max="${tasks.length}"></progress>`;
  const note =
    reason === ""
      ? ""
      : `<p class="note attention">${escape(diagnosticSummary(reason))}</p>`;
  return `
        <dl class="facts">
          <div><dt>Started</dt><dd>${formatRunDate(group.startedAt)}</dd></div>
          <div><dt>Duration</dt><dd class="duration"></dd></div>
          <div><dt>Deliverables</dt><dd>${completed} of ${tasks.length} completed${progress}</dd></div>
        </dl>
        ${note}
    `;
};

export const deliverablesMarkup = (
  group: OrchestrationGroupModel,
  tasks: readonly TaskRowModel[],
  merger: PhaseChipModel | undefined,
): string => {
  const attention = tasks.filter((task) => taskNeedsAttention(task)).length;
  const planner = group.globalChips.find((chip) => chip.phase === "planner");
  const count =
    attention === 0
      ? ""
      : `<span class="count attention">${attention} ${attention === 1 ? "needs" : "need"} attention</span>`;
  const body =
    tasks.length === 0
      ? `<p class="empty">${planner?.status === "running" ? "Waiting for the planner." : "No deliverables recorded."}</p>`
      : `<div class="tasks">${tasks.map((task) => taskRow(task, group, merger)).join("")}</div>`;
  const orchestration = orchestrationPhases(group);
  return `
        ${
          orchestration === ""
            ? ""
            : `<div class="section-heading"><h3>Orchestration</h3></div>${orchestration}`
        }
        <div class="section-heading"><h3>Deliverables</h3>${count}</div>
        ${body}
    `;
};

export const tagMarkup = (tags: readonly string[]): string =>
  tags
    .map(
      (tag) => `
        <span class="tag">${escape(tag)}
          <button type="button" data-remove-tag="${escape(tag)}" aria-label="Remove tag ${escape(tag)}">×</button>
        </span>`,
    )
    .join("");
