import { formatDuration, formatRunDate } from "../format-run-time.js";
import type { DashboardRun } from "../types.js";
import { defineIssueLink } from "./issue-link.js";
import { defineStatusBadge } from "./status-badge.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; }
  .card {
    width: 100%;
    text-align: left;
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 12px;
    cursor: pointer;
  }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .card.active { border-color: var(--accent); }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
  .name { font-weight: 600; overflow-wrap: anywhere; min-width: 0; flex: 1 1 auto; }
  .abort {
    background: transparent;
    color: var(--danger);
    border: 1px solid var(--danger);
    border-radius: var(--radius);
    padding: 2px 8px;
    cursor: pointer;
    font: inherit;
    font-size: 11px;
    margin-top: 6px;
  }
  .meta { display: block; color: var(--fg-muted); font-size: 12px; margin-top: 4px; overflow-wrap: anywhere; }
`;

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export class RunCard extends HTMLElement {
  private readonly root: ShadowRoot;
  private _run: DashboardRun | null = null;
  private selected = false;

  constructor() {
    super();
    defineStatusBadge();
    defineIssueLink();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style><div class="card"></div>`;
    this.root.querySelector(".card")?.addEventListener("click", (event) => {
      if ((event.target as HTMLElement).closest(".abort") !== null) return;
      if (this._run === null) return;
      this.dispatchEvent(
        new CustomEvent("select-run", {
          bubbles: true,
          composed: true,
          detail: { runId: this._run.runId },
        }),
      );
    });
    this.root.addEventListener("click", (event) => {
      if ((event.target as HTMLElement).closest(".abort") === null) return;
      if (this._run === null) return;
      this.dispatchEvent(
        new CustomEvent("abort-run", {
          bubbles: true,
          composed: true,
          detail: { runId: this._run.runId },
        }),
      );
    });
    this.root.addEventListener("keydown", (event) => {
      if (
        !(event.target instanceof HTMLElement) ||
        !event.target.matches(".card")
      )
        return;
      const key = (event as KeyboardEvent).key;
      if (key !== "Enter" && key !== " ") return;
      if (this._run === null) return;
      event.preventDefault();
      this.dispatchEvent(
        new CustomEvent("select-run", {
          bubbles: true,
          composed: true,
          detail: { runId: this._run.runId },
        }),
      );
    });
  }

  get run(): DashboardRun | null {
    return this._run;
  }

  set run(value: DashboardRun | null) {
    this._run = value;
    this.render();
  }

  get active(): boolean {
    return this.selected;
  }

  set active(value: boolean) {
    this.selected = value;
    this.render();
  }

  private render(): void {
    const card = this.root.querySelector<HTMLElement>(".card");
    if (card === null) return;
    if (this._run === null) {
      card.innerHTML = "";
      return;
    }
    const run = this._run;
    card.className = `card${this.selected ? " active" : ""}`;
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.setAttribute("aria-label", `Select run ${run.label}, ${run.status}`);
    const issue = run.issue;
    const duration =
      run.finishedAt === undefined
        ? ""
        : ` · ${formatDuration(run.startedAt, run.finishedAt)}`;
    card.innerHTML = `
      <div class="row">
        <status-badge status="${run.status}"></status-badge>
        <span class="name">${escapeHtml(run.label)}</span>
      </div>
      <span class="meta">${escapeHtml(run.workspaceName ?? "working copy")} · ${formatRunDate(run.startedAt)}${duration}</span>
      ${issue !== undefined ? `<issue-link href="${escapeHtml(issue.url)}" label="#${String(issue.number)} ${escapeHtml(issue.title)}"></issue-link>` : ""}
      ${run.status === "running" ? '<button class="abort" type="button">Abort</button>' : ""}
    `;
  }
}

export const defineRunCard = (): void => {
  if (!customElements.get("run-card")) {
    customElements.define("run-card", RunCard);
  }
};
