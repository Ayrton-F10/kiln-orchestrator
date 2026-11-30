import { icon, statusBadge } from "../dashboard-icons.js";
import { formatRunDate } from "../format-run-time.js";
import { PHASE_LABEL, PHASE_ORDER } from "../group-runs.js";
import type {
  ChipStatus,
  OrchestrationGroupModel,
  PhaseChipModel,
  TaskRowModel,
} from "../group-runs.js";
import {
  diagnosticSummary,
  orchestrationTitle,
} from "../orchestration-presentation.js";

const escape = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const statusLabels: Record<ChipStatus, string> = {
  queued: "Queued",
  running: "Running",
  completed: "Completed",
  failed: "Failed",
  aborted: "Aborted",
  blocked: "Blocked",
};
const reviewLabels = {
  approved: "Approved",
  "changes requested": "Changes requested",
  skipped: "Skipped · no diff",
  "not reviewed": "Not reviewed",
};

const phaseLink = (phase: PhaseChipModel | undefined, label: string): string =>
  phase?.runId === undefined
    ? escape(label)
    : `<button type="button" data-run-id="${escape(phase.runId)}">${escape(label)}</button>`;

export const taskNeedsAttention = (task: TaskRowModel): boolean =>
  task.blocked || task.status === "failed" || task.status === "aborted";

const lastMatching = <T>(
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

const latestPhase = (task: TaskRowModel): PhaseChipModel | undefined =>
  task.chips.find(
    (chip) => chip.status === "failed" || chip.status === "aborted",
  ) ?? lastMatching(task.chips, (chip) => chip.runId !== undefined);
const chipLabel = (status: ChipStatus | undefined, blocked: boolean): string =>
  statusLabels[status ?? (blocked ? "blocked" : "queued")];
const reviewLabel = (
  task: TaskRowModel,
  reviewer: PhaseChipModel | undefined,
): string => {
  if (task.outcome !== undefined) {
    return reviewLabels[task.outcome.review];
  }
  if (reviewer?.status === "completed") {
    return "Review finished";
  }
  return chipLabel(reviewer?.status, task.blocked);
};

const implementationLabel = (
  task: TaskRowModel,
  implementer: PhaseChipModel | undefined,
): string =>
  task.outcome?.noChanges === true
    ? "Already present"
    : chipLabel(implementer?.status, task.blocked);

const integrationLabel = (
  task: TaskRowModel,
  merger: PhaseChipModel | undefined,
  group: OrchestrationGroupModel,
): string => {
  if (task.outcome?.noChanges === true) {
    return "No changes to integrate";
  }
  if (task.status !== "completed") {
    return taskNeedsAttention(task) || group.outcome !== undefined
      ? "Not integrated"
      : "Pending";
  }
  if (merger?.status === "completed") {
    return "Merger completed";
  }
  return statusLabels[merger?.status ?? "queued"];
};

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
      <p class="task-status${attention ? " attention" : ""}">${task.blocked ? "Blocked" : statusLabels[task.status]}</p>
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

export const taskRow = (
  task: TaskRowModel,
  group: OrchestrationGroupModel,
  merger: PhaseChipModel | undefined,
): string => {
  const implementer = task.chips.find((chip) => chip.phase === "implementer");
  const reviewer = lastMatching(
    task.chips,
    (chip) =>
      (chip.phase === "reviewer" || chip.phase === "re-reviewer") &&
      chip.runId !== undefined,
  );
  const { outcome } = task;
  const attention = taskNeedsAttention(task);
  const dependency = blockedDependency(task, group);
  const relevant = latestPhase(dependency ?? task);
  const reason = attentionReason(task, dependency, relevant);
  const integrate = task.status === "completed" && outcome?.noChanges !== true;
  const labels = {
    review: reviewLabel(task, reviewer),
    implementation: implementationLabel(task, implementer),
    integration: integrationLabel(task, merger, group),
  };
  return `${taskRowHead(task, attention)}
    <dl class="outcomes">
      <div><dt>Implementation</dt><dd>${phaseLink(implementer, labels.implementation)}</dd></div>
      <div><dt>Review</dt><dd>${phaseLink(reviewer, labels.review)}</dd></div>
      <div><dt>Integration</dt><dd>${integrate ? phaseLink(merger, labels.integration) : escape(labels.integration)}</dd></div>
    </dl>
    ${attention ? taskRowNote(reason, relevant) : ""}
    ${taskBrief(task)}
  </article>`;
};

export const agentPhases = (group: OrchestrationGroupModel): string => {
  const entries = [
    ...group.globalChips.map((chip) => ({ chip, context: "Orchestration" })),
    ...group.tasks.flatMap((task) =>
      task.chips.map((chip) => ({ chip, context: task.title })),
    ),
  ];
  const phases = PHASE_ORDER.map((phase) => {
    const matches = entries.filter(({ chip }) => chip.phase === phase);
    if (matches.length === 0) {
      return "";
    }
    const failed = matches.some(({ chip }) => chip.status === "failed");
    return `<details data-phase="${phase}"${failed ? " open" : ""}>
      <summary>${PHASE_LABEL[phase]} · ${matches.length}</summary>
      <ul>${matches
        .map(
          ({ chip, context }) =>
            `<li>${chip.status === "blocked" ? "" : icon(chip.status)}${phaseLink(chip, `${context} · ${statusLabels[chip.status]}`)}</li>`,
        )
        .join("")}</ul>
    </details>`;
  }).join("");
  return phases === "" ? "" : `<h3>Agent phases</h3>${phases}`;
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
  return `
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
