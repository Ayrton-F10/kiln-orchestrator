import { icon } from "../dashboard-icons.js";
import {
  formatDuration,
  formatRunDate,
  formatRunDay,
} from "../format-run-time.js";
import type { OrchestrationGroupModel, PhaseChipModel } from "../group-runs.js";
import { orchestrationTitle } from "../orchestration-presentation.js";
import type { RunStatus } from "../types.js";
import { defineIssueLink } from "./issue-link.js";
import { definePhaseChip } from "./phase-chip.js";
import type { PhaseChip } from "./phase-chip.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; min-width: 0; }
  .orch {
    border-radius: var(--radius);
    background: var(--bg-elev);
  }
  :host([compact]) .orch { background: transparent; }
  :host([compact]) .overview { width: 100%; border-radius: 7px; padding: 6px 10px 6px 22px; min-height: 40px; }
  :host([compact]) .overview[aria-current] .name { color: var(--fg); }
  :host([compact]) .identity { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 7px; }
  :host([compact]) .facts { display: none; }
  :host([compact]) .history-tag { background: var(--bg-elev); padding-inline: 7px; font-size: 11px; }
  :host([compact]) issue-link { display: none; }
  issue-link { font-size: 11px; }
  .issue-row { padding: 8px 12px 0; }
  .hp-icon { width: 16px; height: 16px; flex: 0 0 16px; align-self: center; color: var(--fg-muted); }
  [data-icon="running"] { color: var(--running, var(--accent)); }
  [data-icon="completed"] { color: var(--success); }
  [data-icon="failed"] { color: var(--danger); }
  [data-icon="aborted"] { color: var(--warn); }
  .row-date { flex: 0 0 auto; font-size: 12px; color: var(--fg-muted); }
  .orch.active { background: var(--selected); }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .parent { display: flex; align-items: stretch; }
  .overview, .disclosure {
    background: transparent; border: 0; color: var(--fg); font: inherit; cursor: pointer;
  }
  .overview {
    flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px;
    padding: 10px 6px 10px 12px; text-align: left; border-radius: 9px 0 0 0;
  }
  .overview[aria-current="true"] .name { color: var(--accent); }
  .disclosure { min-width: 38px; padding: 0 10px; color: var(--fg-muted); border-radius: 0 9px 0 0; }
  .overview:hover, .disclosure:hover, .task-row:hover { background: color-mix(in srgb, var(--fg) 8%, transparent); }
  .identity { flex: 1; min-width: 0; display: grid; gap: 3px; }
  .display-id { color: var(--fg-muted); font: 11px var(--mono); margin-inline-end: 5px; }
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
  .history-tags { display: flex; flex-wrap: wrap; gap: 4px; }
  .history-tag {
    max-width: 100%; overflow-wrap: anywhere; color: var(--fg-muted); background: var(--bg);
    border-radius: 999px; padding: 0 5px; font-size: 10px;
  }
  .index { font-family: var(--mono); min-width: 2ch; }
  .global-chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 12px 10px; }
  .tasks { display: grid; gap: 4px; padding: 0 4px 4px; }
  .task { min-width: 0; background: var(--bg); border-radius: 7px; }
  .task-row {
    border-radius: 7px;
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
  .brief-toggle { color: var(--fg-muted); width: 10px; text-align: center; }
  .task-row.static { cursor: default; }
  .task-row.static:hover { background: transparent; }
  .task-title {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
    font-size: 13px;
  }
  .blocked-badge {
    color: var(--fg-muted);
    background: var(--bg-strong);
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
    overflow-wrap: anywhere;
  }
  .hidden, [hidden] { display: none; }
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
  private overviewSelected = false;
  private collapsedByUser: boolean | undefined;
  private openTaskKey: string | null = null;
  private lastSignature = "";

  constructor() {
    super();
    definePhaseChip();
    defineIssueLink();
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
    this.render();
    this.updateSelection();
    for (const chip of this.root.querySelectorAll("phase-chip")) {
      chip.toggleAttribute(
        "active",
        value !== null && chip.getAttribute("run-id") === value,
      );
    }
  }

  set overviewActive(value: boolean) {
    if (this.overviewSelected === value) return;
    this.overviewSelected = value;
    this.render();
    this.updateSelection();
  }

  private get collapsed(): boolean {
    return (
      this.collapsedByUser ??
      (!this.overviewSelected &&
        this._group?.status !== "running" &&
        (this._selectedRunId === null ||
          this._group?.runIds.includes(this._selectedRunId) !== true))
    );
  }

  private updateSelection(): void {
    this.root
      .querySelector(".orch")
      ?.classList.toggle(
        "active",
        this.overviewSelected ||
          (this._selectedRunId !== null &&
            this._group?.runIds.includes(this._selectedRunId) === true),
      );
    const overview = this.root.querySelector(".overview");
    if (this.overviewSelected) overview?.setAttribute("aria-current", "true");
    else overview?.removeAttribute("aria-current");
  }

  private signature(): string {
    const group = this._group;
    if (group === null) return "";
    const chip = (entry: PhaseChipModel): string =>
      `${entry.phase}:${entry.status}:${entry.runId ?? ""}:${entry.partial === true ? "p" : ""}`;
    return [
      group.orchestrationId,
      group.displayId,
      group.name,
      group.status,
      group.startedAt,
      group.finishedAt ?? "",
      group.issue?.url ?? group.issueRef ?? "",
      group.issue?.title ?? "",
      JSON.stringify(group.history?.tags ?? []),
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

    const article = element("article", "orch");
    const parent = element("div", "parent");
    const overview = element<HTMLButtonElement>("button", "overview");
    overview.type = "button";
    const title = orchestrationTitle(group.name, group.tasks);
    overview.title = title;
    overview.addEventListener("click", () => {
      this.dispatchEvent(
        new CustomEvent("select-orchestration", {
          bubbles: true,
          composed: true,
          detail: { orchestrationId: group.orchestrationId },
        }),
      );
    });
    const disclosure = element<HTMLButtonElement>("button", "disclosure");
    disclosure.type = "button";
    disclosure.textContent = this.collapsed ? "›" : "⌄";
    disclosure.setAttribute("aria-expanded", String(!this.collapsed));
    disclosure.setAttribute(
      "aria-label",
      `${this.collapsed ? "Expand" : "Collapse"} ${title} phases`,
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
    const name = span("name", "");
    if (group.displayId !== undefined) {
      name.append(span("display-id", group.displayId), " ");
    }
    name.append(title);
    identity.append(name, facts);
    const tags = group.history?.tags ?? [];
    if (tags.length > 0) {
      const labels = element("span", "history-tags");
      labels.append(...tags.map((tag) => span("history-tag", tag)));
      identity.append(labels);
    }
    if (this.hasAttribute("compact")) {
      const marker = document.createElement("span");
      marker.innerHTML = icon(group.status);
      overview.setAttribute(
        "aria-label",
        `${group.displayId === undefined ? "" : group.displayId + " "}${title}, ${group.status}`,
      );
      overview.append(
        marker,
        identity,
        span("row-date", formatRunDay(group.startedAt)),
      );
      article.append(overview);
      host.replaceChildren(article);
      return;
    }
    overview.append(dot(group.status), identity);
    disclosure.addEventListener("click", () => {
      this.collapsedByUser = !this.collapsed;
      this.render();
      this.root.querySelector<HTMLButtonElement>(".disclosure")?.focus();
    });
    parent.append(overview, disclosure);
    article.append(parent);

    const body = element("div", "body");
    if (this.collapsed) body.classList.add("hidden");

    const issue = group.issue;
    const issueRef = group.issueRef;
    if (issue !== undefined || issueRef !== undefined) {
      const issueRow = element("div", "issue-row");
      const link = document.createElement("issue-link");
      if (issue !== undefined) {
        link.setAttribute("href", issue.url);
        link.setAttribute("label", `#${String(issue.number)} ${issue.title}`);
      } else if (issueRef !== undefined) {
        link.setAttribute("label", issueRef);
      }
      issueRow.append(link);
      body.append(issueRow);
    }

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
      const description = task.body.trim();
      const toggle =
        description === ""
          ? element("div", "task-row static")
          : element<HTMLButtonElement>("button", "task-row");
      if (toggle instanceof HTMLButtonElement) {
        toggle.type = "button";
        toggle.id = `toggle-${bodyId}`;
        toggle.setAttribute("aria-expanded", String(open));
        toggle.setAttribute("aria-controls", bodyId);
        toggle.title = open
          ? "Hide deliverable brief"
          : "Show deliverable brief";
        toggle.addEventListener("click", () => {
          this.openTaskKey = open ? null : task.key;
          this.render();
          this.root.getElementById(`toggle-${bodyId}`)?.focus();
        });
      }
      toggle.append(span("index", `${String(task.index)}.`));
      toggle.append(dot(task.status));
      toggle.append(span("task-title", task.title));
      if (task.blocked) {
        toggle.append(span("blocked-badge", "blocked"));
      }
      toggle.append(span("wave", `Wave ${String(task.wave)}`));
      if (description !== "") {
        const chevron = span("brief-toggle", open ? "⌄" : "›");
        chevron.setAttribute("aria-hidden", "true");
        toggle.append(chevron);
      }
      row.append(toggle);

      const chips = element("div", "chips");
      for (const chip of task.chips) {
        chips.append(this.chipElement(chip));
      }
      row.append(chips);
      const taskBody = element("div", "task-body");
      taskBody.id = bodyId;
      taskBody.hidden = !open;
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
    this.updateSelection();
  }
}

export const defineOrchestrationCard = (): void => {
  if (!customElements.get("orchestration-card")) {
    customElements.define("orchestration-card", OrchestrationCard);
  }
};
