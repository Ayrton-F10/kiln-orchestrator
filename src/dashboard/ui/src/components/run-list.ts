import { groupRuns } from "../group-runs.js";
import type { OrchestrationGroupModel } from "../group-runs.js";
import type { DashboardRun, OrchestrationPlan } from "../types.js";
import { defineOrchestrationCard } from "./orchestration-card.js";
import { defineRunCard } from "./run-card.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; min-width: 0; overflow: hidden; }
  .heading { font-size: 12px; text-transform: uppercase; letter-spacing: .1em; color: var(--fg-muted); margin: 0 0 10px; }
  .list { display: grid; gap: 8px; min-width: 0; }
  .empty { color: var(--fg-muted); font-size: 12px; padding: 12px 0; }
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

  constructor() {
    super();
    defineOrchestrationCard();
    defineRunCard();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style>
      <h2 class="heading">Runs</h2>
      <div class="list" aria-live="polite"></div>`;
  }

  get runs(): DashboardRun[] {
    return this._runs;
  }

  set runs(value: DashboardRun[]) {
    this._runs = value;
    this.render();
  }

  get plans(): OrchestrationPlan[] {
    return this._plans;
  }

  set plans(value: OrchestrationPlan[]) {
    this._plans = value;
    this.render();
  }

  get selectedRunId(): string | null {
    return this.selectedId;
  }

  set selectedRunId(value: string | null) {
    this.selectedId = value;
    this.render();
  }

  private render(): void {
    const list = this.root.querySelector<HTMLElement>(".list");
    if (list === null) return;
    if (this._runs.length === 0 && this._plans.length === 0) {
      list.replaceChildren(
        Object.assign(document.createElement("div"), {
          className: "empty",
          textContent: "No runs yet — start one to see progress.",
        }),
      );
      return;
    }

    const grouped = groupRuns(this._runs, this._plans);
    const items: ListItem[] = [
      ...grouped.orchestrations.map(
        (group): ListItem => ({
          key: `orchestration:${group.orchestrationId}`,
          kind: "orchestration",
          group,
        }),
      ),
      ...grouped.standalone.map(
        (run): ListItem => ({ key: `run:${run.runId}`, kind: "run", run }),
      ),
    ];

    // Reuse elements by key so an accordion stays open across live updates.
    const existing = new Map<string, HTMLElement>();
    for (const child of [...list.children] as HTMLElement[]) {
      const key = child.getAttribute("data-key");
      if (key !== null) existing.set(key, child);
    }

    const next: HTMLElement[] = [];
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
      next.push(entry);
    }
    list.replaceChildren(...next);
  }
}

export const defineRunList = (): void => {
  if (!customElements.get("run-list")) {
    customElements.define("run-list", RunList);
  }
};
