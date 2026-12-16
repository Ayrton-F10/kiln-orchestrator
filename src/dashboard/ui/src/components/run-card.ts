import { icon } from "../dashboard-icons.js";
import {
  formatDuration,
  formatRunDate,
  formatRunDay,
} from "../format-run-time.js";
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
    border: 0;
    border-radius: var(--radius);
    padding: 12px;
    cursor: pointer;
  }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .card:hover { background: var(--hover); }
  .card.active { background: var(--selected); }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
  .name { font-weight: 600; overflow-wrap: anywhere; min-width: 0; flex: 1 1 auto; }
  code { color: var(--fg-muted); font: 11px var(--mono); }
  .abort {
    background: var(--danger-surface);
    color: var(--danger);
    border: 0;
    border-radius: var(--radius);
    padding: 2px 8px;
    cursor: pointer;
    font: inherit;
    font-size: 11px;
    margin-top: 6px;
  }
  .abort:disabled {
    opacity: .6;
    cursor: wait;
  }
  .row-icon, .row-date { display: none; }
  :host([compact]) .card { background: transparent; padding: 6px 10px 6px 22px; border-radius: 7px; min-height: 40px; }
  :host([compact]) .card:hover { background: var(--hover); }
  :host([compact]) .row { flex-wrap: nowrap; }
  :host([compact]) status-badge, :host([compact]) .meta,
  :host([compact]) .abort, :host([compact]) issue-link { display: none; }
  :host([compact]) .row-icon { display: inline-flex; color: var(--fg-muted); }
  .hp-icon { width: 16px; height: 16px; }
  [data-icon="running"] { color: var(--running, var(--accent)); }
  [data-icon="completed"] { color: var(--success); }
  [data-icon="failed"] { color: var(--danger); }
  [data-icon="aborted"] { color: var(--warn); }
  :host([compact]) .row-date { display: block; flex: 0 0 auto; font-size: 12px; color: var(--fg-muted); }
  .meta { display: block; color: var(--fg-muted); font-size: 12px; margin-top: 4px; overflow-wrap: anywhere; }
`;

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const fromAbortButton = (event: Event): boolean =>
  event.target instanceof Element && event.target.closest(".abort") !== null;

const isCardTarget = (event: Event): boolean =>
  event.target instanceof HTMLElement && event.target.matches(".card");

export class RunCard extends HTMLElement {
  private readonly root: ShadowRoot;
  private _run: DashboardRun | null = null;
  private selected = false;
  private aborting = false;

  constructor() {
    super();
    defineStatusBadge();
    defineIssueLink();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style><div class="card"></div>`;
    this.root.querySelector(".card")?.addEventListener("click", (event) => {
      if (!fromAbortButton(event)) {
        this.dispatchRun("select-run");
      }
    });
    this.root.addEventListener("click", (event) => {
      if (fromAbortButton(event)) {
        this.dispatchRun("abort-run");
      }
    });
    this.root.addEventListener("keydown", (event) => {
      if (!(event instanceof KeyboardEvent) || !isCardTarget(event)) {
        return;
      }
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }
      event.preventDefault();
      this.dispatchRun("select-run");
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

  get abortPending(): boolean {
    return this.aborting;
  }

  set abortPending(value: boolean) {
    if (this.aborting === value) {
      return;
    }
    this.aborting = value;
    this.render();
  }

  private dispatchRun(type: "select-run" | "abort-run"): void {
    const { _run } = this;
    if (_run === null) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent(type, {
        bubbles: true,
        composed: true,
        detail: { runId: _run.runId },
      }),
    );
  }

  private render(): void {
    const card = this.root.querySelector<HTMLElement>(".card");
    if (card === null) {
      return;
    }
    if (this._run === null) {
      card.innerHTML = "";
      return;
    }
    const run = this._run;
    card.className = `card${this.selected ? " active" : ""}`;
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.setAttribute("aria-label", `Select run ${run.label}, ${run.status}`);
    const { issue } = run;
    const duration =
      run.finishedAt === undefined
        ? ""
        : ` · ${formatDuration(run.startedAt, run.finishedAt)}`;
    card.innerHTML = `
      <div class="row">
        <status-badge status="${run.status}"></status-badge>
        <span class="row-icon">${icon(run.status)}</span>
        <span class="name">${run.displayId === undefined ? "" : `<code>${escapeHtml(run.displayId)}</code> `}${escapeHtml(run.label)}</span>
        <time class="row-date" datetime="${escapeHtml(run.startedAt)}">${formatRunDay(run.startedAt)}</time>
      </div>
      <span class="meta">${escapeHtml(run.workspaceName ?? "working copy")} · ${formatRunDate(run.startedAt)}${duration}</span>
      ${issue === undefined ? "" : `<issue-link href="${escapeHtml(issue.url)}" label="#${String(issue.number)} ${escapeHtml(issue.title)}"></issue-link>`}
      ${run.status === "running" ? `<button class="abort" type="button" ${this.aborting ? "disabled" : ""}>${this.aborting ? "Aborting…" : "Abort"}</button>` : ""}
    `;
  }
}

export const defineRunCard = (): void => {
  if (!customElements.get("run-card")) {
    customElements.define("run-card", RunCard);
  }
};
