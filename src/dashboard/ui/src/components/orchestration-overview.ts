import { icon, statusBadge, statusIconStyles } from "../dashboard-icons.js";
import { PHASE_LABEL, PHASE_ORDER } from "../group-runs.js";
import { formatDuration, formatRunDate } from "../format-run-time.js";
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
import type { OrchestrationHistoryEdit } from "../types.js";

const styles = `
  ${statusIconStyles}
  * { box-sizing: border-box; }
  :host { display: block; }
  :host([hidden]) { display: none; }
  .panel { border-radius: 14px; background: var(--bg-elev); }
  .head, .deliverables, .agent-phases { padding: clamp(16px, 2.4vw, 26px); }
  .title-row {
    display: flex; align-items: baseline; justify-content: space-between; gap: 12px;
    margin-block: 1px 10px;
  }
  .display-id { color: var(--fg-muted); font: 12px var(--mono); }
  .title-state { display: flex; flex-wrap: wrap; justify-content: end; align-items: center; gap: 5px; }
  .archived-label {
    border-radius: 999px; color: var(--fg-muted); background: var(--bg);
    padding: 2px 8px; font-size: 11px; white-space: nowrap;
  }
  h2 { margin: 0; font-size: 19px; letter-spacing: -.025em; overflow-wrap: anywhere; }
  h3 { margin: 0; font-size: 15px; }
  .agent-phases:empty { display: none; }
  .agent-phases h3 { margin-bottom: 8px; }
  .agent-phases summary, .task-brief summary { cursor: pointer; padding: 5px 0; }
  .agent-phases ul { padding-left: 24px; margin: 0 0 8px; list-style: none; }
  .agent-phases li, .task-brief p { margin: 3px 0; color: var(--fg-muted); }
  .agent-phases .hp-icon { width: 15px; height: 15px; margin-inline-end: 5px; vertical-align: middle; }
  .agent-phases [data-icon="failed"] { color: var(--danger); }
  .agent-phases [data-icon="running"] { color: var(--running, var(--accent)); }
  .agent-phases [data-icon="completed"] { color: var(--success); }
  .task-brief { grid-column: 1 / -1; font-size: 12px; }
  .task-brief p { white-space: pre-wrap; overflow-wrap: anywhere; }
  .facts, .outcomes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px 16px; }
  .facts { margin: 24px 0 0; }
  .facts dt, .outcomes dt { color: var(--fg-muted); font-size: 11px; margin-bottom: 3px; }
  dd { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
  .global-phases { display: flex; flex-wrap: wrap; gap: 6px 16px; margin-top: 14px; }
  .history {
    display: grid; gap: 8px;
  }
  .history-row, .tags, .tag-form { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .history-row { justify-content: space-between; gap: 8px 16px; }
  .tags { min-width: 0; }
  .tag-label { color: var(--fg-muted); font-size: 12px; margin-right: 2px; }
  .tag {
    display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px;
    max-width: 100%; overflow-wrap: anywhere;
    color: var(--fg); background: var(--bg); border-radius: 999px; font-size: 12px;
  }
  .tag button { color: var(--fg-muted); text-decoration: none; padding: 0 3px; }
  .tag-form input, .history button.control {
    color: var(--fg); background: var(--bg); border: 0;
    border-radius: 7px; font: inherit; font-size: 12px; text-decoration: none; padding: 5px 8px;
  }
  .history button.add-tag, .history button.archive { color: var(--fg-muted); }
  .history button.archive:hover, .history button.add-tag:hover { color: var(--fg); }
  .tag-form input { flex: 0 1 220px; min-width: 100px; }
  .history button.control:enabled:hover { background: var(--hover); }
  .history button:disabled { opacity: .6; cursor: wait; }
  .history-error { color: var(--danger); font-size: 12px; margin: 0; }
  [hidden] { display: none !important; }
  .section-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
  .count, .empty { color: var(--fg-muted); font-size: 12px; }
  .tasks { display: grid; gap: 6px; }
  .task {
    display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 2fr); gap: 10px 16px;
    padding: 13px 14px; border-radius: var(--radius); background: var(--bg);
  }
  .task.needs-attention { background: color-mix(in srgb, var(--danger) 5%, var(--bg)); }
  .task h4 { margin: 0; font-size: 14px; overflow-wrap: anywhere; }
  .task-status { color: var(--fg-muted); font-size: 12px; margin-block: 3px 0; }
  .outcomes { margin: 0; }
  .attention { color: var(--danger); }
  .note { grid-column: 1 / -1; margin: 0; font-size: 12px; overflow-wrap: anywhere; }
  .head .note { margin-top: 12px; }
  .task .note {
    display: flex; align-items: baseline; justify-content: space-between; gap: 6px 16px; flex-wrap: wrap;
  }
  progress {
    display: block; width: min(100%, 140px); height: 5px; margin-top: 7px;
    appearance: none; border: 0; border-radius: 99px; background: var(--bg-strong); overflow: hidden;
  }
  progress::-webkit-progress-bar { background: var(--bg-strong); }
  progress::-webkit-progress-value { background: var(--success); border-radius: 99px; }
  progress::-moz-progress-bar { background: var(--success); border-radius: 99px; }
  button {
    color: var(--accent); text-decoration: underline; text-underline-offset: 2px; text-align: start;
    border: 0; background: none; font: inherit; cursor: pointer; padding: 0;
  }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  @media (max-width: 1160px) {
    .task { grid-template-columns: minmax(0, 1fr); }
  }
  @media (max-width: 480px) {
    .facts, .outcomes { gap: 9px; }
    dd { font-size: 12px; }
  }
`;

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

const phaseLink = (phase: PhaseChipModel | undefined, label: string): string =>
  phase?.runId === undefined
    ? escape(label)
    : `<button type="button" data-run-id="${escape(phase.runId)}">${escape(label)}</button>`;

const taskNeedsAttention = (task: TaskRowModel): boolean =>
  task.blocked || task.status === "failed" || task.status === "aborted";

const latestPhase = (task: TaskRowModel): PhaseChipModel | undefined =>
  task.chips.find(
    (chip) => chip.status === "failed" || chip.status === "aborted",
  ) ?? task.chips.filter((chip) => chip.runId !== undefined).at(-1);

const taskRow = (
  task: TaskRowModel,
  group: OrchestrationGroupModel,
  merger: PhaseChipModel | undefined,
): string => {
  const implementer = task.chips.find((chip) => chip.phase === "implementer");
  const reviewer = task.chips
    .filter(
      (chip) =>
        (chip.phase === "reviewer" || chip.phase === "re-reviewer") &&
        chip.runId !== undefined,
    )
    .at(-1);
  const outcome = task.outcome;
  const reviewLabels = {
    approved: "Approved",
    "changes requested": "Changes requested",
    skipped: "Skipped · no diff",
    "not reviewed": "Not reviewed",
  };
  const review =
    outcome === undefined
      ? reviewer?.status === "completed"
        ? "Review finished"
        : statusLabels[
            reviewer?.status ?? (task.blocked ? "blocked" : "queued")
          ]
      : reviewLabels[outcome.review];
  const implementation =
    outcome?.noChanges === true
      ? "Already present"
      : statusLabels[
          implementer?.status ?? (task.blocked ? "blocked" : "queued")
        ];
  const attention = taskNeedsAttention(task);
  const dependency = task.blocked
    ? group.tasks.find(
        (item) => task.dependsOn.includes(item.key) && taskNeedsAttention(item),
      )
    : undefined;
  const relevant =
    dependency === undefined ? latestPhase(task) : latestPhase(dependency);
  const reason =
    dependency !== undefined
      ? `Blocked by ${dependency.title}.`
      : (outcome?.detail ??
        relevant?.error ??
        (task.blocked ? "A dependency failed." : ""));
  const ready = task.status === "completed";
  const integration =
    outcome?.noChanges === true
      ? "No changes to integrate"
      : ready && merger?.status === "completed"
        ? "Merger completed"
        : ready
          ? statusLabels[merger?.status ?? "queued"]
          : attention || group.outcome !== undefined
            ? "Not integrated"
            : "Pending";
  return `<article class="task${attention ? " needs-attention" : ""}">
    <div>
      <h4>${escape(task.title)}</h4>
      <p class="task-status${attention ? " attention" : ""}">${task.blocked ? "Blocked" : statusLabels[task.status]}</p>
    </div>
    <dl class="outcomes">
      <div><dt>Implementation</dt><dd>${phaseLink(implementer, implementation)}</dd></div>
      <div><dt>Review</dt><dd>${phaseLink(reviewer, review)}</dd></div>
      <div><dt>Integration</dt><dd>${ready && outcome?.noChanges !== true ? phaseLink(merger, integration) : escape(integration)}</dd></div>
    </dl>
    ${
      attention
        ? `<p class="note attention"><span>${escape(diagnosticSummary(reason) || "This deliverable needs attention.")}</span>
      ${relevant?.runId === undefined ? "" : phaseLink(relevant, `Open ${relevant.label.toLowerCase()}`)}</p>`
        : ""
    }
    ${task.body.trim() === "" ? "" : `<details class="task-brief" data-brief="${escape(task.key)}"><summary>Task brief</summary><p>${escape(task.body)}</p></details>`}
  </article>`;
};

const agentPhases = (group: OrchestrationGroupModel): string => {
  const entries = [
    ...group.globalChips.map((chip) => ({ chip, context: "Orchestration" })),
    ...group.tasks.flatMap((task) =>
      task.chips.map((chip) => ({ chip, context: task.title })),
    ),
  ];
  const phases = PHASE_ORDER.map((phase) => {
    const matches = entries.filter(({ chip }) => chip.phase === phase);
    if (matches.length === 0) return "";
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

const preserveDisclosure = (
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

export class OrchestrationOverview extends HTMLElement {
  private readonly root: ShadowRoot;
  private groupModel: OrchestrationGroupModel | undefined;
  private titleMarkup = "";
  private headMarkup = "";
  private deliverablesMarkup = "";
  private phaseMarkup = "";
  private renderedTags = "";
  private editingHistory = false;
  saveHistory:
    | ((id: string, edit: OrchestrationHistoryEdit) => Promise<void>)
    | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style>
      <div class="title-row"></div>
      <section class="panel" aria-label="Orchestration overview">
        <header class="head">
        <section class="history" aria-label="Tags and archive">
          <div class="history-row">
            <div class="tags"><span class="tag-label">Tags</span><span class="tags tag-values"></span>
              <button class="control add-tag" type="button" aria-expanded="false">+ Add tag</button>
            </div>
            <button class="control archive" type="button">Archive</button>
          </div>
          <form class="tag-form" hidden>
            <input aria-label="New tag" placeholder="Type a tag" required>
            <button class="control" type="submit">Add</button>
            <button class="control cancel-tag" type="button">Cancel</button>
          </form>
          <p class="history-error" role="alert" hidden></p>
        </section>
          <div class="facts-panel"></div>
        </header>
        <div class="deliverables"></div>
        <div class="agent-phases"></div>
      </section>`;
    this.root
      .querySelector(".add-tag")!
      .addEventListener("click", () => this.openTagForm(true));
    this.root
      .querySelector(".cancel-tag")!
      .addEventListener("click", () => this.openTagForm(false));
    this.root
      .querySelector(".tag-form")!
      .addEventListener("submit", (event) => {
        event.preventDefault();
        const tag = this.root
          .querySelector<HTMLInputElement>(".tag-form input")!
          .value.trim();
        if (tag !== "") void this.editHistory({ action: "add-tag", tag });
      });
    this.root.querySelector(".archive")!.addEventListener("click", () => {
      void this.editHistory({
        action: "set-archived",
        archived: this.groupModel?.history?.archived !== true,
      });
    });
    this.root.addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      const tag =
        target.closest<HTMLButtonElement>("[data-remove-tag]")?.dataset
          .removeTag;
      if (tag !== undefined) {
        void this.editHistory({ action: "remove-tag", tag });
        return;
      }
      const runId =
        target.closest<HTMLButtonElement>("[data-run-id]")?.dataset.runId;
      if (runId === undefined) return;
      this.dispatchEvent(
        new CustomEvent("select-run", {
          bubbles: true,
          composed: true,
          detail: { runId },
        }),
      );
    });
  }

  connectedCallback(): void {
    this.timer = setInterval(() => this.updateDuration(), 1000);
  }

  disconnectedCallback(): void {
    clearInterval(this.timer);
  }

  set group(value: OrchestrationGroupModel | undefined) {
    if (this.groupModel?.orchestrationId !== value?.orchestrationId) {
      this.root.querySelector(".agent-phases")?.replaceChildren();
      this.phaseMarkup = "";
      this.root.querySelector(".deliverables")?.replaceChildren();
      this.deliverablesMarkup = "";
      this.openTagForm(false, false);
      this.setHistoryError("");
    }
    this.groupModel = value;
    this.render();
    this.renderHistory();
  }

  private openTagForm(open: boolean, focus = true): void {
    const form = this.root.querySelector<HTMLFormElement>(".tag-form")!;
    const input = form.querySelector("input")!;
    const toggle = this.root.querySelector<HTMLButtonElement>(".add-tag")!;
    const wasOpen = !form.hidden;
    form.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (!open) form.reset();
    if (focus && (open || wasOpen)) (open ? input : toggle).focus();
  }

  private setHistoryError(message: string): void {
    const error = this.root.querySelector<HTMLElement>(".history-error")!;
    error.textContent = message;
    error.hidden = message === "";
  }

  private async editHistory(edit: OrchestrationHistoryEdit): Promise<void> {
    const group = this.groupModel;
    if (
      group === undefined ||
      this.saveHistory === undefined ||
      this.editingHistory
    )
      return;
    this.editingHistory = true;
    this.setHistoryError("");
    this.renderHistory();
    try {
      await this.saveHistory(group.orchestrationId, edit);
      if (
        this.groupModel?.orchestrationId === group.orchestrationId &&
        edit.action === "add-tag"
      ) {
        this.openTagForm(false, false);
      }
    } catch (error) {
      if (this.groupModel?.orchestrationId === group.orchestrationId) {
        this.setHistoryError(
          error instanceof Error ? error.message : String(error),
        );
      }
    } finally {
      this.editingHistory = false;
      this.renderHistory();
      if (
        this.groupModel?.orchestrationId === group.orchestrationId &&
        edit.action === "add-tag"
      ) {
        const form = this.root.querySelector<HTMLFormElement>(".tag-form")!;
        (form.hidden
          ? this.root.querySelector<HTMLButtonElement>(".add-tag")
          : form.querySelector("input")
        )?.focus();
      }
    }
  }

  private renderHistory(): void {
    const metadata = this.groupModel?.history;
    const archive = this.root.querySelector<HTMLButtonElement>(".archive")!;
    archive.textContent =
      metadata?.archived === true ? "Restore from archive" : "Archive";
    const tags = metadata?.tags ?? [];
    const signature = JSON.stringify(tags);
    if (signature !== this.renderedTags) {
      this.renderedTags = signature;
      this.root.querySelector(".tag-values")!.innerHTML = tags
        .map(
          (tag) => `
        <span class="tag">${escape(tag)}
          <button type="button" data-remove-tag="${escape(tag)}" aria-label="Remove tag ${escape(tag)}">×</button>
        </span>`,
        )
        .join("");
    }
    for (const button of this.root.querySelectorAll<HTMLButtonElement>(
      ".history button",
    )) {
      button.disabled = this.editingHistory || this.saveHistory === undefined;
    }
  }

  private updateDuration(): void {
    const group = this.groupModel;
    const duration = this.root.querySelector(".duration");
    if (group === undefined || duration === null) return;
    const value =
      group.status === "queued" && group.runIds.length === 0
        ? "—"
        : formatDuration(group.startedAt, group.finishedAt);
    if (duration.textContent !== value) duration.textContent = value;
  }

  private render(): void {
    const group = this.groupModel;
    if (group === undefined) return;
    const planner = group.globalChips.find((chip) => chip.phase === "planner");
    const merger = group.globalChips.find((chip) => chip.phase === "merger");
    const tasks = [...group.tasks].sort(
      (left, right) =>
        Number(taskNeedsAttention(right)) - Number(taskNeedsAttention(left)),
    );
    const attention = tasks.filter(taskNeedsAttention).length;
    const completed = tasks.filter(
      (task) => task.status === "completed",
    ).length;
    const reason =
      group.outcome?.detail ?? planner?.error ?? merger?.error ?? "";
    const title = `<h2>${group.displayId === undefined ? "" : `<code class="display-id">${escape(group.displayId)}</code> `}${escape(orchestrationTitle(group.name, group.tasks))}</h2>
      <div class="title-state">${group.history?.archived === true ? '<span class="archived-label">Archived</span>' : ""}
        ${statusBadge(group.status)}
      </div>`;
    const head = `
        <dl class="facts">
          <div><dt>Started</dt><dd>${formatRunDate(group.startedAt)}</dd></div>
          <div><dt>Duration</dt><dd class="duration"></dd></div>
          <div><dt>Deliverables</dt><dd>${completed} of ${tasks.length} completed${tasks.length === 0 ? "" : `<progress aria-label="Deliverables completed" value="${completed}" max="${tasks.length}"></progress>`}</dd></div>
        </dl>
        ${reason === "" ? "" : `<p class="note attention">${escape(diagnosticSummary(reason))}</p>`}
    `;
    const deliverables = `
        <div class="section-heading"><h3>Deliverables</h3>${attention === 0 ? "" : `<span class="count attention">${attention} ${attention === 1 ? "needs" : "need"} attention</span>`}</div>
        ${
          tasks.length === 0
            ? `<p class="empty">${planner?.status === "running" ? "Waiting for the planner." : "No deliverables recorded."}</p>`
            : `<div class="tasks">${tasks.map((task) => taskRow(task, group, merger)).join("")}</div>`
        }
    `;
    if (title !== this.titleMarkup) {
      this.root.querySelector(".title-row")!.innerHTML = title;
      this.titleMarkup = title;
    }
    if (head !== this.headMarkup) {
      this.root.querySelector(".facts-panel")!.innerHTML = head;
      this.headMarkup = head;
    }
    if (deliverables !== this.deliverablesMarkup) {
      preserveDisclosure(
        this.root.querySelector(".deliverables")!,
        deliverables,
        "data-brief",
      );
      this.deliverablesMarkup = deliverables;
    }
    const phases = agentPhases(group);
    if (phases !== this.phaseMarkup) {
      preserveDisclosure(
        this.root.querySelector(".agent-phases")!,
        phases,
        "data-phase",
      );
      this.phaseMarkup = phases;
    }
    this.updateDuration();
  }
}

export const defineOrchestrationOverview = (): void => {
  if (!customElements.get("orchestration-overview")) {
    customElements.define("orchestration-overview", OrchestrationOverview);
  }
};
