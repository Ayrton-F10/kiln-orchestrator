import type { DashboardRun } from "../types.js";
import { defineRunCard } from "./run-card.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; min-width: 0; overflow: hidden; }
  .heading { font-size: 12px; text-transform: uppercase; letter-spacing: .1em; color: var(--fg-muted); margin: 0 0 10px; }
  .list { display: grid; gap: 8px; min-width: 0; }
  .empty { color: var(--fg-muted); font-size: 12px; padding: 12px 0; }
`;

export class RunList extends HTMLElement {
  private readonly root: ShadowRoot;
  private _runs: DashboardRun[] = [];
  private selectedId: string | null = null;

  constructor() {
    super();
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
    if (this._runs.length === 0) {
      list.innerHTML =
        '<div class="empty">No runs yet — start one to see progress.</div>';
      return;
    }
    if (list.childElementCount !== this._runs.length) {
      list.replaceChildren(
        ...this._runs.map(() => document.createElement("run-card")),
      );
    }
    this._runs.forEach((run, index) => {
      const card = list.children.item(index) as HTMLElement & {
        run: DashboardRun;
        active: boolean;
      };
      card.run = run;
      card.active = run.runId === this.selectedId;
    });
  }
}

export const defineRunList = (): void => {
  if (!customElements.get("run-list")) {
    customElements.define("run-list", RunList);
  }
};
