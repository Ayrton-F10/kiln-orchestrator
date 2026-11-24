import { formatDuration, formatRunDate } from "../format-run-time.js";
import type { OrchestrationGroupModel, PhaseChipModel } from "../group-runs.js";
import type { RunStatus } from "../types.js";
import { definePhaseChip } from "./phase-chip.js";
import type { PhaseChip } from "./phase-chip.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; min-width: 0; }
  .orch {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg-elev);
  }
  .orch.active { border-color: var(--accent); }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .parent {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    background: transparent;
    border: 0;
    color: var(--fg);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .parent:hover, .task-row:hover { background: rgba(127, 127, 127, .08); }
  .identity { flex: 1; min-width: 0; display: grid; gap: 3px; }
  .facts { display: flex; flex-wrap: wrap; gap: 2px 8px; }
  .name {
    min-width: 0;
    overflow-wrap: anywhere;
    font-weight: 650;
  }
  .count, .elapsed, .wave, .index {
    color: var(--fg-muted);
    font-size: 11px;
    white-space: nowrap;
  }
  .index { font-family: var(--mono); min-width: 2ch; }
  .chevron { color: var(--fg-muted); font-size: 12px; }
  .global-chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 12px 10px; }
  .tasks { border-top: 1px solid var(--border); }
  .task { min-width: 0; }
  .task + .task { border-top: 1px solid var(--border); }
  .task-row {
    border-radius: 0 0 9px 9px;
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    background: transparent;
    border: 0;
    color: var(--fg);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .task-title {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
    font-size: 13px;
  }
  .blocked-badge {
    color: var(--fg-muted);
    border: 1px dashed var(--fg-muted);
    border-radius: 999px;
    font-size: 10px;
    padding: 1px 6px;
    text-transform: uppercase;
    letter-spacing: .04em;
  }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 12px 10px 36px; }
  .description {
    margin: 0;
    padding: 0 12px 12px 36px;
    color: var(--fg-muted);
    font-size: 12px;
    white-space: pre-wrap;
  }
  .hidden { display: none; }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    flex: 0 0 auto;
    background: var(--fg-muted);
  }
  .dot.running { background: var(--accent); }
  .dot.completed { background: var(--success); }
  .dot.failed { background: var(--danger); }
  .dot.aborted { background: var(--warn); }
`;

const span = (className: string, text: string): HTMLSpanElement => {
  const element = document.createElement("span");
  element.className = className;
  element.textContent = text;
  return element;
};

const dot = (status: RunStatus): HTMLSpanElement => span(`dot ${status}`, "");

const element = <T extends HTMLElement>(tag: string, className: string): T => {
  const created = document.createElement(tag) as T;
  created.className = className;
  return created;
};

export class OrchestrationCard extends HTMLElement {
  private readonly root: ShadowRoot;
  private _group: OrchestrationGroupModel | null = null;
  private _selectedRunId: string | null = null;
  private collapsed = false;
  private openTaskKey: string | null = null;
  private lastSignature = "";

  constructor() {
    super();
    definePhaseChip();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style><div class="host"></div>`;
  }

  get group(): OrchestrationGroupModel | null {
    return this._group;
  }

  set group(value: OrchestrationGroupModel | null) {
    this._group = value;
    this.render();
  }

  get selectedRunId(): string | null {
    return this._selectedRunId;
  }

  set selectedRunId(value: string | null) {
    if (this._selectedRunId === value) return;
    this._selectedRunId = value;
    this.root
      .querySelector(".orch")
      ?.classList.toggle(
        "active",
        value !== null && this._group?.runIds.includes(value) === true,
      );
    for (const chip of this.root.querySelectorAll("phase-chip")) {
      chip.toggleAttribute(
        "active",
        value !== null && chip.getAttribute("run-id") === value,
      );
    }
  }

  private signature(): string {
    const group = this._group;
    if (group === null) return "";
    const chip = (entry: PhaseChipModel): string =>
      `${entry.phase}:${entry.status}:${entry.runId ?? ""}:${entry.partial === true ? "p" : ""}`;
    return [
      group.orchestrationId,
      group.name,
      group.status,
      group.startedAt,
      group.finishedAt ?? "",
      this.collapsed ? "collapsed" : "open",
      this.openTaskKey ?? "",
      ...group.globalChips.map(chip),
      ...group.tasks.flatMap((task) => [
        task.key,
        task.title,
        task.body,
        String(task.index),
        String(task.wave),
        task.status,
        task.blocked ? "blocked" : "",
        ...task.chips.map(chip),
      ]),
    ].join("|");
  }

  private chipElement(chip: PhaseChipModel): PhaseChip {
    const created = document.createElement("phase-chip") as PhaseChip;
    created.setAttribute("phase", chip.phase);
    created.setAttribute("status", chip.status);
    created.setAttribute("label", chip.label);
    if (chip.runId !== undefined) created.setAttribute("run-id", chip.runId);
    if (chip.partial === true) created.setAttribute("partial", "");
    if (chip.runId !== undefined && chip.runId === this._selectedRunId) {
      created.setAttribute("active", "");
    }
    return created;
  }

  private taskBodyId(key: string): string {
    const group = this._group;
    const prefix = group?.orchestrationId ?? "orchestration";
    return `${prefix}-${key}`.replaceAll(/[^\w-]+/gu, "-");
  }

  private render(): void {
    const host = this.root.querySelector<HTMLElement>(".host");
    const group = this._group;
    if (host === null) return;
    const signature = this.signature();
    if (signature === this.lastSignature) return;
    this.lastSignature = signature;
    if (group === null) {
      host.replaceChildren();
      return;
    }

    const active =
      this._selectedRunId !== null &&
      group.runIds.includes(this._selectedRunId);
    const article = element("article", active ? "orch active" : "orch");
    const parent = element<HTMLButtonElement>("button", "parent");
    parent.type = "button";
    parent.setAttribute("aria-expanded", String(!this.collapsed));
    parent.setAttribute(
      "aria-label",
      `${group.name}, ${group.status}, ${String(group.tasks.length)} deliverables`,
    );
    const identity = element("span", "identity");
    const date = formatRunDate(group.startedAt);
    const facts = element("span", "facts");
    facts.append(
      span("count", group.status[0].toUpperCase() + group.status.slice(1)),
      span("count", date),
    );
    if (group.finishedAt !== undefined) {
      facts.append(
        span("elapsed", formatDuration(group.startedAt, group.finishedAt)),
      );
    }
    identity.append(span("name", group.name), facts);
    parent.append(
      dot(group.status),
      identity,
      span("chevron", this.collapsed ? "›" : "⌄"),
    );
    parent.addEventListener("click", () => {
      this.collapsed = !this.collapsed;
      this.lastSignature = "";
      this.render();
      this.root.querySelector<HTMLButtonElement>(".parent")?.focus();
    });
    article.append(parent);

    const body = element("div", "body");
    if (this.collapsed) body.classList.add("hidden");

    if (group.globalChips.length > 0) {
      const globalRow = element("div", "global-chips");
      for (const chip of group.globalChips) {
        globalRow.append(this.chipElement(chip));
      }
      body.append(globalRow);
    }

    const tasks = element("div", "tasks");
    for (const task of group.tasks) {
      const row = element("div", "task");
      const open = this.openTaskKey === task.key;
      const bodyId = this.taskBodyId(task.key);
      const toggle = element<HTMLButtonElement>("button", "task-row");
      toggle.type = "button";
      toggle.id = `toggle-${bodyId}`;
      toggle.setAttribute("aria-expanded", String(open));
      toggle.setAttribute("aria-controls", bodyId);
      toggle.append(span("index", `${String(task.index)}.`));
      toggle.append(dot(task.status));
      toggle.append(span("task-title", task.title));
      if (task.blocked) {
        toggle.append(span("blocked-badge", "blocked"));
      }
      toggle.append(span("wave", `Wave ${String(task.wave)}`));
      toggle.addEventListener("click", () => {
        this.openTaskKey = open ? null : task.key;
        this.lastSignature = "";
        this.render();
        this.root.getElementById(`toggle-${bodyId}`)?.focus();
      });
      row.append(toggle);

      const taskBody = element("div", "task-body");
      taskBody.id = bodyId;
      if (!open) taskBody.classList.add("hidden");
      const chips = element("div", "chips");
      for (const chip of task.chips) {
        chips.append(this.chipElement(chip));
      }
      taskBody.append(chips);
      const description = task.body.trim();
      if (description !== "") {
        const text = element("p", "description");
        text.textContent = description;
        taskBody.append(text);
      }
      row.append(taskBody);
      tasks.append(row);
    }
    body.append(tasks);
    article.append(body);
    host.replaceChildren(article);
  }
}

export const defineOrchestrationCard = (): void => {
  if (!customElements.get("orchestration-card")) {
    customElements.define("orchestration-card", OrchestrationCard);
  }
};
