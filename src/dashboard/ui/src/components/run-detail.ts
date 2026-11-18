import type { DashboardRun } from "../types.js";
import { defineAgentStream } from "./agent-stream.js";
import { defineIssueLink } from "./issue-link.js";
import { defineReviewReport } from "./review-report.js";
import { defineStatusBadge } from "./status-badge.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; overflow: auto; }
  .heading { font-size: 12px; text-transform: uppercase; letter-spacing: .1em; color: var(--fg-muted); margin: 0 0 10px; }
  .title { font-size: 18px; margin: 0 0 8px; }
  .row { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
  .meta { color: var(--fg-muted); font-size: 12px; }
  .empty { color: var(--fg-muted); font-size: 12px; padding: 12px 0; }
  agent-stream { display: block; margin-top: 16px; }
  review-report { display: block; margin-top: 16px; }
  .error { color: var(--danger); font-size: 12px; white-space: pre-wrap; margin: 8px 0; }
`;

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

export class RunDetail extends HTMLElement {
  private readonly root: ShadowRoot;
  private _run: DashboardRun | null = null;
  private _cwd = "";

  constructor() {
    super();
    defineAgentStream();
    defineIssueLink();
    defineReviewReport();
    defineStatusBadge();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style><div class="content"></div>`;
  }

  get run(): DashboardRun | null {
    return this._run;
  }

  set run(value: DashboardRun | null) {
    this._run = value;
    this.render();
  }

  get cwd(): string {
    return this._cwd;
  }

  set cwd(value: string) {
    if (this._cwd === value) return;
    this._cwd = value;
    this.render();
  }

  private render(): void {
    const content = this.root.querySelector<HTMLElement>(".content");
    if (content === null) return;
    if (this._run === null) {
      content.innerHTML =
        '<h2 class="heading">Run detail</h2><div class="empty">Select a run from the list.</div>';
      return;
    }
    const run = this._run;
    const issue = run.issue;
    const meta = run.meta;
    const phase =
      meta === undefined
        ? ""
        : `${meta.phase}${meta.taskKey === undefined ? "" : ` · ${meta.taskKey}`}`;
    content.innerHTML = `
      <h2 class="heading">Run detail</h2>
      <h3 class="title">${escapeHtml(run.label)}</h3>
      <div class="row">
        <status-badge status="${run.status}"></status-badge>
        <span class="meta">iteration ${String(run.iteration)} · ${escapeHtml(run.workspaceName ?? "working copy")}${phase === "" ? "" : ` · ${escapeHtml(phase)}`}</span>
      </div>
      ${run.error === undefined ? "" : `<div class="error">${escapeHtml(run.error)}</div>`}
      ${issue !== undefined ? `<div class="row"><issue-link href="${escapeHtml(issue.url)}" label="#${String(issue.number)} ${escapeHtml(issue.title)}"></issue-link></div>` : ""}
      ${run.reportPath === undefined ? "" : "<review-report></review-report>"}
      <agent-stream></agent-stream>
    `;
    const stream = content.querySelector("agent-stream") as HTMLElement & {
      events: DashboardRun["events"];
    };
    stream.events = run.events;
    const report = content.querySelector("review-report") as
      | (HTMLElement & { runId: string; cwd: string })
      | null;
    if (report !== null) {
      report.cwd = this._cwd;
      report.runId = run.runId;
      // Make the review chip's selection land on the summary report.
      requestAnimationFrame(() => {
        report.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    }
  }
}

export const defineRunDetail = (): void => {
  if (!customElements.get("run-detail")) {
    customElements.define("run-detail", RunDetail);
  }
};
