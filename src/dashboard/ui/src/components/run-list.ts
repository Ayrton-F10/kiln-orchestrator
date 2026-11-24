import { groupRuns } from "../group-runs.js";
import type { OrchestrationGroupModel } from "../group-runs.js";
import type { DashboardRun, OrchestrationPlan } from "../types.js";
import { defineOrchestrationCard } from "./orchestration-card.js";
import { defineRunCard } from "./run-card.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; min-width: 0; }
  .heading { font-size: 19px; letter-spacing: -.025em; margin: 0; }
  .header { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; margin-block: 1px 12px; }
  .count, .empty { color: var(--fg-muted); font-size: 12px; }
  .filters { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; margin-bottom: 14px; }
  input, select {
    width: 100%; min-width: 0; color: var(--fg); background: var(--bg-elev);
    border: 1px solid var(--border); border-radius: 8px; padding: 7px 9px; font: inherit; font-size: 12px;
  }
  input::placeholder { color: var(--fg-muted); }
  .list { display: grid; gap: 8px; min-width: 0; }
  .empty { margin: 0; padding: 16px; border: 1px dashed var(--border); border-radius: var(--radius); }
  .empty[hidden] { display: none; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
`;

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
}

interface RunCardElement extends HTMLElement {
  run: DashboardRun | null;
  active: boolean;
}

export class RunList extends HTMLElement {
  private readonly root: ShadowRoot;
  private _runs: DashboardRun[] = [];
  private _plans: OrchestrationPlan[] = [];
  private selectedId: string | null = null;
  private loading = true;
  private grouped = groupRuns([], []);

  constructor() {
    super();
    defineOrchestrationCard();
    defineRunCard();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style>
      <div class="header"><h2 class="heading">Run history</h2><span class="count"></span></div>
      <div class="filters">
        <input type="search" aria-label="Search run history" placeholder="Search runs…">
        <select aria-label="Filter by status">
          <option value="">All statuses</option>
          <option value="running">Running</option>
          <option value="queued">Queued</option>
          <option value="completed">Completed</option>
          <option value="failed">Failed</option>
          <option value="aborted">Aborted</option>
        </select>
      </div>
      <p class="empty" role="status"></p>
      <div class="list"></div>`;
    this.root
      .querySelector("input")
      ?.addEventListener("input", () => this.render());
    this.root
      .querySelector("select")
      ?.addEventListener("change", () => this.render());
  }

  update(
    runs: DashboardRun[],
    plans: OrchestrationPlan[],
    selectedId: string | null,
    loading: boolean,
  ): void {
    if (this._runs !== runs || this._plans !== plans) {
      this.grouped = groupRuns(runs, plans);
      this._runs = runs;
      this._plans = plans;
    }
    this.selectedId = selectedId;
    this.loading = loading;
    this.render();
  }

  private render(): void {
    const list = this.root.querySelector<HTMLElement>(".list")!;
    const count = this.root.querySelector<HTMLElement>(".count")!;
    const empty = this.root.querySelector<HTMLElement>(".empty")!;
    const query = this.root
      .querySelector<HTMLInputElement>("input")!
      .value.trim()
      .toLowerCase();
    const status = this.root.querySelector<HTMLSelectElement>("select")!.value;
    const { orchestrations, standalone } = this.grouped;
    const matches = (
      runStatus: string,
      ...fields: (string | undefined)[]
    ): boolean =>
      (status === "" || status === runStatus) &&
      (query === "" ||
        fields.some((field) => field?.toLowerCase().includes(query)));
    const items: ListItem[] = [
      ...orchestrations
        .filter((group) =>
          matches(
            group.status,
            group.name,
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
      ...standalone
        .filter((run) =>
          matches(
            run.status,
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
    count.textContent = this.loading
      ? ""
      : items.length === total
        ? String(total)
        : `${items.length} of ${total}`;
    empty.hidden = items.length > 0;
    empty.textContent = this.loading
      ? "Loading runs…"
      : total === 0
        ? "No runs yet. Start an orchestration to see it here."
        : "No runs match these filters.";

    // Reuse elements by key so an accordion stays open across live updates.
    const existing = new Map<string, HTMLElement>();
    for (const child of [...list.children] as HTMLElement[]) {
      const key = child.getAttribute("data-key");
      if (key !== null) existing.set(key, child);
    }

    let position = 0;
    for (const item of items) {
      let entry = existing.get(item.key);
      if (entry === undefined) {
        entry = document.createElement(
          item.kind === "orchestration" ? "orchestration-card" : "run-card",
        );
        entry.setAttribute("data-key", item.key);
      }
      existing.delete(item.key);
      if (item.kind === "orchestration") {
        const card = entry as OrchestrationCardElement;
        card.group = item.group;
        card.selectedRunId = this.selectedId;
      } else {
        const card = entry as RunCardElement;
        card.run = item.run;
        card.active = item.run.runId === this.selectedId;
      }
      const current = list.children[position] ?? null;
      if (current !== entry) list.insertBefore(entry, current);
      position++;
    }
    for (const entry of existing.values()) entry.remove();
  }
}

export const defineRunList = (): void => {
  if (!customElements.get("run-list")) {
    customElements.define("run-list", RunList);
  }
};
