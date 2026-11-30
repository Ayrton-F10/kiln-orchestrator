import { icon } from "../dashboard-icons.js";
import { groupRuns } from "../group-runs.js";
import type { OrchestrationGroupModel } from "../group-runs.js";
import { orchestrationTitle } from "../orchestration-presentation.js";
import type {
  DashboardRun,
  OrchestrationHistory,
  OrchestrationPlan,
  RunStatus,
} from "../types.js";
import { defineOrchestrationCard } from "./orchestration-card.js";
import { defineRunCard } from "./run-card.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; min-width: 0; }
  .heading { font-size: 19px; letter-spacing: -.025em; margin: 0; }
  .header { display: flex; align-items: center; gap: 10px; margin-block: 1px 10px; }
  .header .count { margin-inline-start: auto; }
  .count, .empty { color: var(--fg-muted); font-size: 12px; }
  .views {
    display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3px;
    background: var(--bg-elev); border-radius: 10px;
    padding: 3px; margin-bottom: 10px;
  }
  .views button {
    display: flex; align-items: center; justify-content: center; gap: 7px;
    color: var(--fg-muted); border: 0; background: none; font-weight: 600;
    outline-offset: -2px; border-radius: 7px; padding: 5px 7px;
  }
  .views .view-count {
    min-width: 19px; padding-inline: 4px; border-radius: 99px; text-align: center;
    background: var(--bg); color: var(--fg-muted); font-size: 10px; font-variant-numeric: tabular-nums;
  }
  .toolbar { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
  .statuses { display: flex; flex-wrap: wrap; gap: 6px; margin-block: 8px; }
  input, button {
    width: 100%; min-width: 0; color: var(--fg); background: var(--bg-elev);
    border: 0; border-radius: 8px; padding: 7px 9px; font: inherit; font-size: 12px;
  }
  .tag-filter { margin: 0 0 10px; }
  .tag-trigger {
    display: inline-flex; align-items: center; gap: 7px; min-width: 0; max-width: 100%;
    padding: 5px 8px; list-style: none; cursor: pointer;
    color: var(--fg); background: var(--bg-elev);
    border-radius: 7px; font-size: 12px;
  }
  .tag-trigger::-webkit-details-marker { display: none; }
  .tag-filter[open] .tag-chevron { rotate: 180deg; }
  .tag-selection { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tag-options {
    display: grid; gap: 2px; padding: 4px; margin-top: 5px; max-height: 175px;
    overflow: auto; scrollbar-width: thin; background: var(--bg-elev); border-radius: 8px;
  }
  .tag-options button {
    display: flex; gap: 8px; align-items: center; justify-content: space-between; border-radius: 5px;
    text-align: start; white-space: normal; overflow-wrap: anywhere;
    border: 0; background: transparent; padding: 4px 7px;
  }
  .tag-options button:focus-visible { outline-offset: -2px; }
  button { width: auto; cursor: pointer; white-space: nowrap; }
  button:hover, .tag-trigger:hover { background: var(--hover); }
  button[aria-pressed="true"], .tag-trigger[data-active] {
    color: var(--accent); background: var(--selected);
  }
  .status { display: inline-flex; align-items: center; gap: 6px; border-radius: 999px; padding: 3px 8px; }
  .running { --status-color: var(--accent); }
  .completed { --status-color: var(--success); }
  .failed { --status-color: var(--danger); }
  .aborted { --status-color: var(--warn); }
  .dot {
    display: inline-block; width: 6px; height: 6px; border-radius: 50%;
    background: var(--status-color, var(--fg-muted));
  }
  input::placeholder { color: var(--fg-muted); }
  .list { display: grid; gap: 8px; min-width: 0; }
  .empty { margin: 0; padding: 16px; background: var(--bg-elev); border-radius: var(--radius); }
  details[data-group] { margin-bottom: 8px; }
  details[data-group] > summary {
    --tint: var(--status-color, var(--fg-muted));
    cursor: pointer; color: var(--fg); font-size: 13px; padding: 7px 10px;
    border-radius: 8px; background: color-mix(in srgb, var(--tint) 12%, var(--bg-elev));
  }
  details[data-group] > summary:hover { background: color-mix(in srgb, var(--tint) 20%, var(--bg-elev)); }
  details[data-group] > summary::marker { color: var(--tint); }
  summary .dot { margin-inline: 4px 6px; vertical-align: 2px; }
  summary .count { float: inline-end; font-variant-numeric: tabular-nums; }
  details .list { margin-top: 7px; }
  .filter-controls > summary { display: none; }
  .hp-icon { width: 16px; height: 16px; vertical-align: middle; margin-inline: 4px 7px; }
  [data-icon="running"] { color: var(--running, var(--accent)); }
  [data-icon="failed"] { color: var(--danger); }
  [data-icon="completed"] { color: var(--success); }
  [data-icon="aborted"] { color: var(--warn); }
  [data-icon="queued"] { color: var(--fg-muted); }
  :host([pane]) .header, :host([pane]) .views, :host([pane]) .toolbar input, :host([pane]) .tag-trigger { display: none; }
  :host([pane]) .filter-controls { margin-bottom: 10px; }
  :host([pane]) .filter-controls > summary { display: list-item; cursor: pointer; color: var(--fg-muted); font-size: 12px; padding-block: 3px; }
  :host([pane]) .filter-controls .toolbar { display: block; margin-block-start: 5px; }
  :host([pane]) .tag-options { display: flex; flex-wrap: wrap; padding: 0; max-height: none; background: transparent; }
  :host([pane]) .tag-options button { border-radius: 999px; background: var(--bg-elev); padding: 4px 10px; }
  :host([pane]) .tag-options button[aria-pressed="true"] { color: var(--fg); background: var(--selected); }
  :host([pane]) details[data-group] > summary { background: var(--bg-elev); }
  :host([pane]) details[data-group] > summary:hover { background: var(--hover); }
  :host([pane]) details[data-group] > summary::marker { color: var(--fg-muted); }
  :host([pane]) summary .count { float: none; margin-inline-start: 8px; }
  :host([pane]) .list { gap: 1px; }
  [hidden] { display: none; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
`;

const STATUSES = {
  running: "Running",
  failed: "Failed",
  queued: "Queued",
  completed: "Completed",
  aborted: "Aborted",
} satisfies Record<RunStatus, string>;

const statusEntries = Object.entries(STATUSES) as [RunStatus, string][];

type ListItem =
  | {
      readonly key: string;
      readonly kind: "orchestration";
      readonly group: OrchestrationGroupModel;
    }
  | { readonly key: string; readonly kind: "run"; readonly run: DashboardRun };

interface OrchestrationCardElement extends HTMLElement {
  group: OrchestrationGroupModel | null;
  selectedRunId: string | null;
  overviewActive: boolean;
}

interface RunCardElement extends HTMLElement {
  run: DashboardRun | null;
  active: boolean;
}

export class RunList extends HTMLElement {
  private readonly root: ShadowRoot;
  private _runs: DashboardRun[] = [];
  private _plans: OrchestrationPlan[] = [];
  private history: readonly OrchestrationHistory[] | undefined;
  private selectedId: string | null = null;
  private loading = true;
  private selectedOrchestrationId: string | null = null;
  private grouped = groupRuns([], []);
  private readonly statuses = new Set<RunStatus>();
  private groupByStatus = false;
  private showArchived = false;
  private availableTags = "";
  private selectedTag = "";

  constructor() {
    super();
    defineOrchestrationCard();
    defineRunCard();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style>
      <div class="header"><h2 class="heading">Run history</h2><span class="count"></span><slot name="new-run"></slot></div>
      <div class="views" role="group" aria-label="Run history view">
        <button class="active-filter" type="button" aria-pressed="true">History <span class="view-count" aria-hidden="true"></span></button>
        <button class="archive-filter" type="button" aria-pressed="false">Archived <span class="view-count" aria-hidden="true"></span></button>
      </div>
      <details class="filter-controls" open><summary>Filters</summary>
      <div class="toolbar">
        <input type="search" aria-label="Search run history" placeholder="Search runs…">
        <button class="group-toggle" type="button" aria-pressed="false">Group by status</button>
      </div>
      <div class="statuses" role="group" aria-label="Filter by status">
        <button class="status" type="button" data-status="" aria-pressed="true">Any status</button>
        ${statusEntries
          .map(
            ([status, label]) => `
          <button class="status" type="button" data-status="${status}" aria-pressed="false">
            <span class="dot ${status}" aria-hidden="true"></span>${label}
          </button>`,
          )
          .join("")}
      </div>
      </details>
      <details class="tag-filter" hidden>
        <summary class="tag-trigger" aria-label="Filter by tag">
          <span class="tag-selection">All tags</span><span class="tag-chevron" aria-hidden="true">⌄</span>
        </summary>
        <div class="tag-options" role="group" aria-label="Available tags"></div>
      </details>
      <p class="empty" role="status"></p>
      <div class="list flat"></div>
      ${statusEntries
        .map(
          ([status, label]) => `
        <details data-group="${status}" open hidden>
          <summary class="${status}">${icon(status)}${label}<span class="count"></span></summary>
          <div class="list"></div>
        </details>`,
        )
        .join("")}`;
    this.root
      .querySelector("input")
      ?.addEventListener("input", () => this.render());
    this.root
      .querySelector(".group-toggle")
      ?.addEventListener("click", (event) => {
        this.groupByStatus = !this.groupByStatus;
        (event.currentTarget as HTMLButtonElement).setAttribute(
          "aria-pressed",
          String(this.groupByStatus),
        );
        this.render();
      });

    const tagFilter =
      this.root.querySelector<HTMLDetailsElement>(".tag-filter")!;
    const trigger = tagFilter.querySelector("summary")!;
    const closeTags = (): void => {
      if (this.hasAttribute("pane")) return;
      tagFilter.open = false;
      trigger.focus();
    };
    tagFilter.addEventListener("click", (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
        "button[data-tag]",
      );
      if (button === null || button.dataset.tag === undefined) return;
      this.selectedTag = button.dataset.tag;
      this.render();
      closeTags();
    });
    tagFilter.addEventListener("keydown", (event) => {
      if (
        event.key !== "Escape" ||
        !tagFilter.open ||
        this.hasAttribute("pane")
      )
        return;
      event.preventDefault();
      closeTags();
    });
    this.root
      .querySelector(".active-filter")!
      .addEventListener("click", () => this.switchView(false));
    this.root
      .querySelector(".archive-filter")!
      .addEventListener("click", () => this.switchView(true));

    const clear = this.root.querySelector<HTMLButtonElement>(
      'button[data-status=""]',
    )!;
    const buttons = statusEntries.map(([status]) => ({
      status,
      element: this.root.querySelector<HTMLButtonElement>(
        `button[data-status="${status}"]`,
      )!,
    }));
    const updateFilters = (): void => {
      clear.setAttribute("aria-pressed", String(this.statuses.size === 0));
      for (const { status, element } of buttons) {
        element.setAttribute("aria-pressed", String(this.statuses.has(status)));
      }
      this.render();
    };
    clear.addEventListener("click", () => {
      this.statuses.clear();
      updateFilters();
    });
    for (const { status, element } of buttons) {
      element.addEventListener("click", () => {
        if (!this.statuses.delete(status)) this.statuses.add(status);
        updateFilters();
      });
    }
  }

  connectedCallback(): void {
    if (!this.hasAttribute("pane")) return;
    this.groupByStatus = true;
    this.root
      .querySelector(".group-toggle")
      ?.setAttribute("aria-pressed", "true");
    this.root.querySelector<HTMLDetailsElement>(".filter-controls")!.open =
      false;
  }

  setSearch(value: string): void {
    this.root.querySelector<HTMLInputElement>("input")!.value = value;
    this.render();
  }

  setArchived(archived: boolean): void {
    this.switchView(archived);
  }

  update(
    runs: DashboardRun[],
    plans: OrchestrationPlan[],
    selectedId: string | null,
    loading: boolean,
    orchestrationId: string | null = null,
    history?: readonly OrchestrationHistory[],
  ): void {
    if (
      this._runs !== runs ||
      this._plans !== plans ||
      this.history !== history
    ) {
      this.grouped = groupRuns(runs, plans, history);
      this.history = history;
      this._runs = runs;
      this._plans = plans;
    }
    this.selectedId = selectedId;
    this.selectedOrchestrationId = orchestrationId;
    this.loading = loading;
    this.render();
  }

  getOrchestration(id: string): OrchestrationGroupModel | undefined {
    return this.grouped.orchestrations.find(
      (group) => group.orchestrationId === id,
    );
  }

  get archivedView(): boolean {
    return this.showArchived;
  }

  private switchView(archived: boolean): void {
    if (this.showArchived === archived) return;
    this.showArchived = archived;
    this.root.querySelector<HTMLDetailsElement>(".tag-filter")!.open = false;
    const first = this.render();
    this.dispatchEvent(
      new CustomEvent("history-view-change", {
        bubbles: true,
        composed: true,
        detail: {
          runId: first?.kind === "run" ? first.run.runId : null,
          orchestrationId:
            first?.kind === "orchestration"
              ? first.group.orchestrationId
              : null,
        },
      }),
    );
  }

  private renderTagOptions(groups: readonly OrchestrationGroupModel[]): string {
    const filter = this.root.querySelector<HTMLDetailsElement>(".tag-filter")!;
    const tags = new Map<string, string>();
    for (const group of groups) {
      for (const tag of group.history?.tags ?? []) {
        const key = tag.toLowerCase();
        if (!tags.has(key)) tags.set(key, tag);
      }
    }
    if (!tags.has(this.selectedTag)) this.selectedTag = "";
    const label = tags.get(this.selectedTag) ?? "All tags";
    const trigger = filter.querySelector("summary")!;
    trigger.querySelector(".tag-selection")!.textContent = label;
    trigger.setAttribute("aria-label", `Filter by tag, ${label}`);
    trigger.toggleAttribute("data-active", this.selectedTag !== "");
    const options = [...tags].sort(([, left], [, right]) =>
      left.localeCompare(right),
    );
    const signature = JSON.stringify([this.selectedTag, options]);
    if (signature !== this.availableTags) {
      this.availableTags = signature;
      const buttons = [["", "All tags"], ...options].map(([key, name]) => {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.tag = key;
        button.setAttribute("aria-pressed", String(key === this.selectedTag));
        button.textContent = name;
        if (!this.hasAttribute("pane") && key === this.selectedTag) {
          const check = document.createElement("span");
          check.setAttribute("aria-hidden", "true");
          check.textContent = "✓";
          button.append(check);
        }
        return button;
      });
      filter.querySelector(".tag-options")!.replaceChildren(...buttons);
    }
    filter.hidden = tags.size === 0;
    if (filter.hidden) filter.open = false;
    else if (this.hasAttribute("pane")) filter.open = true;
    return this.selectedTag;
  }

  private render(): ListItem | undefined {
    const count = this.root.querySelector<HTMLElement>(".count")!;
    const empty = this.root.querySelector<HTMLElement>(".empty")!;
    const query = this.root
      .querySelector<HTMLInputElement>("input")!
      .value.trim()
      .toLowerCase();
    const orchestrations = this.grouped.orchestrations.filter(
      (group) => (group.history?.archived === true) === this.showArchived,
    );
    const standalone = this.showArchived ? [] : this.grouped.standalone;
    const selectedTag = this.renderTagOptions(orchestrations);
    const matches = (
      status: RunStatus,
      ...fields: (string | undefined)[]
    ): boolean =>
      (this.statuses.size === 0 || this.statuses.has(status)) &&
      (query === "" ||
        fields.some((field) => field?.toLowerCase().includes(query)));
    const items: ListItem[] = [
      ...orchestrations
        .filter(
          (group) =>
            (selectedTag === "" ||
              group.history?.tags.some(
                (tag) => tag.toLowerCase() === selectedTag,
              ) === true) &&
            matches(
              group.status,
              group.displayId,
              group.name,
              orchestrationTitle(group.name, group.tasks),
              ...(group.history?.tags ?? []),
              ...group.tasks.flatMap((task) => [task.title, task.key]),
            ),
        )
        .map(
          (group): ListItem => ({
            key: `orchestration:${group.orchestrationId}`,
            kind: "orchestration",
            group,
          }),
        ),
      ...(selectedTag === "" ? standalone : [])
        .filter((run) =>
          matches(
            run.status,
            run.displayId,
            run.label,
            run.issue?.title,
            run.issueRef,
            run.workspaceName,
          ),
        )
        .map(
          (run): ListItem => ({ key: `run:${run.runId}`, kind: "run", run }),
        ),
    ];
    items.sort((left, right) => {
      const start = (item: ListItem): string =>
        item.kind === "orchestration"
          ? item.group.startedAt
          : item.run.startedAt;
      return start(right).localeCompare(start(left));
    });
    const total = orchestrations.length + standalone.length;
    const archivedCount = this.grouped.orchestrations.filter(
      (group) => group.history?.archived === true,
    ).length;
    const activeCount =
      this.grouped.orchestrations.length +
      this.grouped.standalone.length -
      archivedCount;
    const activeButton = this.root.querySelector(".active-filter")!;
    const archiveButton = this.root.querySelector(".archive-filter")!;
    activeButton.setAttribute("aria-pressed", String(!this.showArchived));
    archiveButton.setAttribute("aria-pressed", String(this.showArchived));
    activeButton.querySelector(".view-count")!.textContent = this.loading
      ? ""
      : String(activeCount);
    archiveButton.querySelector(".view-count")!.textContent = this.loading
      ? ""
      : String(archivedCount);
    count.textContent =
      this.loading || items.length === total
        ? ""
        : `${items.length} of ${total}`;
    empty.hidden = items.length > 0;
    empty.textContent = this.loading
      ? "Loading runs…"
      : total === 0
        ? this.showArchived
          ? "No archived orchestrations."
          : "No runs in active history."
        : "No runs match these filters.";

    const existing = new Map(
      [...this.root.querySelectorAll<HTMLElement>("[data-key]")].map(
        (entry) => [entry.dataset.key, entry],
      ),
    );
    const flat = this.root.querySelector<HTMLElement>(".flat")!;
    flat.hidden = this.groupByStatus;
    if (this.groupByStatus) {
      const byStatus = new Map<RunStatus, ListItem[]>();
      for (const item of items) {
        const status =
          item.kind === "orchestration" ? item.group.status : item.run.status;
        const group = byStatus.get(status);
        if (group === undefined) byStatus.set(status, [item]);
        else group.push(item);
      }
      for (const section of this.root.querySelectorAll<HTMLDetailsElement>(
        "details[data-group]",
      )) {
        const status = section.dataset.group as RunStatus;
        const group = byStatus.get(status) ?? [];
        section.hidden = group.length === 0;
        section.querySelector(".count")!.textContent = String(group.length);
        this.renderItems(section.querySelector(".list")!, group, existing);
      }
    } else {
      for (const section of this.root.querySelectorAll<HTMLDetailsElement>(
        "details[data-group]",
      )) {
        section.hidden = true;
      }
      this.renderItems(flat, items, existing);
    }
    for (const entry of existing.values()) entry.remove();
    return items[0];
  }

  // Keep card state when grouping changes or the server sends a new snapshot.
  private renderItems(
    list: HTMLElement,
    items: ListItem[],
    existing: Map<string | undefined, HTMLElement>,
  ): void {
    let position = 0;
    for (const item of items) {
      let entry = existing.get(item.key);
      if (entry === undefined) {
        entry = document.createElement(
          item.kind === "orchestration" ? "orchestration-card" : "run-card",
        );
        entry.setAttribute("data-key", item.key);
        entry.toggleAttribute("compact", this.hasAttribute("pane"));
      }
      existing.delete(item.key);
      if (item.kind === "orchestration") {
        const card = entry as OrchestrationCardElement;
        card.group = item.group;
        card.selectedRunId = this.selectedId;
        card.overviewActive =
          item.group.orchestrationId === this.selectedOrchestrationId;
      } else {
        const card = entry as RunCardElement;
        card.run = item.run;
        card.active = item.run.runId === this.selectedId;
      }
      const current = list.children[position] ?? null;
      if (current !== entry) list.insertBefore(entry, current);
      position++;
    }
  }
}

export const defineRunList = (): void => {
  if (!customElements.get("run-list")) {
    customElements.define("run-list", RunList);
  }
};
