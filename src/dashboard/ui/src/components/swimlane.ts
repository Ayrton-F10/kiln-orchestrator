import type { DashboardRun } from "../types.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; }
  .swimlane { overflow-x: auto; }
  .lane { display: flex; align-items: center; gap: 12px; margin-bottom: 10px; min-width: 420px; }
  .dot { width: 10px; height: 10px; border-radius: 50%; flex: 0 0 auto; background: var(--border); }
  .dot.running { background: var(--accent); }
  .dot.completed { background: var(--success); }
  .dot.failed { background: var(--danger); }
  .dot.aborted { background: var(--warn); }
  .label { width: 140px; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .track {
    flex: 1;
    position: relative;
    height: 28px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 6px;
    overflow: hidden;
  }
  .segment {
    position: absolute;
    top: 4px;
    height: 20px;
    border-radius: 4px;
    background: var(--accent);
    opacity: 0.85;
  }
  .segment.completed { background: var(--success); }
  .empty { color: var(--fg-muted); font-size: 12px; padding: 12px 0; }
`;

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

export class Swimlane extends HTMLElement {
  private readonly root: ShadowRoot;
  private _runs: DashboardRun[] = [];

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style><div class="swimlane" role="img"></div>`;
  }

  get runs(): DashboardRun[] {
    return this._runs;
  }

  set runs(value: DashboardRun[]) {
    this._runs = value;
    this.render();
  }

  private render(): void {
    const container = this.root.querySelector<HTMLElement>(".swimlane");
    if (container === null) return;
    if (this._runs.length === 0) {
      container.setAttribute("aria-label", "No parallel runs to display");
      container.innerHTML = `<div class="empty">No parallel runs.</div>`;
      return;
    }
    const summary = this._runs
      .map((run) => `${run.label} ${run.status}`)
      .join(", ");
    container.setAttribute(
      "aria-label",
      `${String(this._runs.length)} runs: ${summary}`,
    );
    container.innerHTML = this._runs
      .map((run) => {
        const count = Math.max(run.iteration, 1);
        const width = 92 / count;
        const segments = Array.from({ length: count }, (_, i) => {
          const left = 4 + i * width;
          const cls =
            run.status === "completed" ? "segment completed" : "segment";
          return `<span class="${cls}" aria-hidden="true" style="left:${left}%;width:${Math.max(width - 2, 4)}%"></span>`;
        }).join("");
        return `<div class="lane">
          <span class="dot ${run.status}" aria-hidden="true"></span>
          <span class="label" aria-hidden="true">${escapeHtml(run.label)}</span>
          <span class="track" aria-hidden="true">${segments}</span>
        </div>`;
      })
      .join("");
  }
}

export const defineSwimlane = (): void => {
  if (!customElements.get("swim-lane")) {
    customElements.define("swim-lane", Swimlane);
  }
};
