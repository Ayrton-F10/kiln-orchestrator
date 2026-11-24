import { formatDuration, formatRunDate } from "../format-run-time.js";
import { PHASE_LABEL } from "../group-runs.js";
import type { DashboardRun } from "../types.js";
import { type AgentStream, defineAgentStream } from "./agent-stream.js";
import { defineIssueLink } from "./issue-link.js";
import { defineReviewReport, type ReviewReport } from "./review-report.js";
import { defineStatusBadge } from "./status-badge.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; min-width: 0; }
  .panel { border: 1px solid var(--border); border-radius: 14px; background: var(--bg-elev); }
  .overview { padding: clamp(16px, 2.4vw, 26px); border-bottom: 1px solid var(--border); }
  .overview[hidden], .panel[hidden], .empty[hidden] { display: none; }
  .title { font-size: clamp(23px, 3vw, 30px); letter-spacing: -.035em; line-height: 1.16; margin: 0; overflow-wrap: anywhere; }
  .context, .empty { color: var(--fg-muted); font-size: 13px; }
  .context { margin: 5px 0 0; overflow-wrap: anywhere; }
  .heading { display: flex; align-items: start; justify-content: space-between; gap: 12px; }
  .facts { display: flex; flex-wrap: wrap; gap: 10px 28px; margin: 18px 0 0; }
  .facts div { min-width: 80px; }
  .facts dt { color: var(--fg-muted); font-size: 11px; margin-bottom: 3px; }
  .facts dd { margin: 0; font-size: 13px; font-weight: 550; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  .empty { margin: 0; padding: 36px 24px; text-align: center; }
  .error { color: var(--danger); font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; margin: 16px 0 0; }
  review-report { margin: 18px 20px; }
  issue-link { display: inline-block; margin-top: 12px; }
  button { color: var(--danger); background: transparent; border: 1px solid var(--border); border-radius: 7px; font: inherit; font-size: 12px; cursor: pointer; padding: 5px 9px; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
`;

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export class RunDetail extends HTMLElement {
  private readonly root: ShadowRoot;
  private _run: DashboardRun | null = null;
  private _cwd = "";
  private timer: ReturnType<typeof setInterval> | undefined;
  private overviewMarkup = "";

  constructor() {
    super();
    defineAgentStream();
    defineIssueLink();
    defineReviewReport();
    defineStatusBadge();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style>
      <section class="panel empty">Select a run to see its details and activity.</section>
      <section class="panel run" aria-label="Selected run" hidden>
        <div class="overview"></div>
        <div class="report"></div>
        <div class="activity"></div>
      </section>`;
    this.root.addEventListener("click", (event) => {
      if (
        this._run === null ||
        !(event.target as HTMLElement).matches(".abort")
      )
        return;
      this.dispatchEvent(
        new CustomEvent("abort-run", {
          bubbles: true,
          composed: true,
          detail: { runId: this._run.runId },
        }),
      );
    });
  }

  connectedCallback(): void {
    this.timer = setInterval(() => this.updateDuration(), 1000);
  }

  disconnectedCallback(): void {
    clearInterval(this.timer);
  }

  get run(): DashboardRun | null {
    return this._run;
  }

  set run(value: DashboardRun | null) {
    const changed = value?.runId !== this._run?.runId;
    this._run = value;
    this.render(changed);
  }

  set cwd(value: string) {
    this._cwd = value;
  }

  private updateDuration(): void {
    const run = this._run;
    const duration = this.root.querySelector(".duration");
    if (run === null || duration === null) return;
    const text =
      run.finishedAt !== undefined || run.status === "running"
        ? formatDuration(run.startedAt, run.finishedAt)
        : "—";
    if (duration.textContent !== text) duration.textContent = text;
  }

  private render(changed: boolean): void {
    const run = this._run;
    this.root.querySelector<HTMLElement>(".empty")!.hidden = run !== null;
    this.root.querySelector<HTMLElement>(".run")!.hidden = run === null;
    if (run === null) {
      this.root.querySelector(".report")!.replaceChildren();
      this.root.querySelector(".activity")!.replaceChildren();
      return;
    }
    const issue = run.issue;
    const meta = run.meta;
    const title = meta?.taskTitle ?? meta?.orchestrationName ?? run.label;
    const context =
      meta === undefined
        ? ""
        : [
            meta.taskTitle === undefined ? undefined : meta.orchestrationName,
            PHASE_LABEL[meta.phase],
            meta.wave === undefined ? undefined : `Wave ${meta.wave}`,
          ]
            .filter(Boolean)
            .join(" · ");
    const markup = `
      <div class="heading">
        <h2 class="title">${escapeHtml(title)}</h2>
        <status-badge status="${run.status}"></status-badge>
      </div>
      ${context === "" ? "" : `<p class="context">${escapeHtml(context)}</p>`}
      <dl class="facts">
        <div><dt>Started</dt><dd><time datetime="${escapeHtml(run.startedAt)}">${formatRunDate(run.startedAt)}</time></dd></div>
        <div><dt>Duration</dt><dd class="duration"></dd></div>
        <div><dt>Iteration</dt><dd>${run.iteration}</dd></div>
        <div><dt>Workspace</dt><dd>${escapeHtml(run.workspaceName ?? "Working copy")}</dd></div>
        ${run.status === "running" ? '<div><button class="abort" type="button">Abort run</button></div>' : ""}
      </dl>
      ${run.error === undefined ? "" : `<p class="error">${escapeHtml(run.error)}</p>`}
      ${issue === undefined ? "" : `<issue-link href="${escapeHtml(issue.url)}" label="#${String(issue.number)} ${escapeHtml(issue.title)}"></issue-link>`}
    `;
    if (markup !== this.overviewMarkup) {
      this.root.querySelector(".overview")!.innerHTML = markup;
      this.overviewMarkup = markup;
    }
    this.updateDuration();

    const reportSlot = this.root.querySelector(".report")!;
    const report = reportSlot.querySelector<ReviewReport>("review-report");
    if (run.reportPath === undefined) {
      report?.remove();
    } else if (
      report === null ||
      report.runId !== run.runId ||
      report.cwd !== this._cwd
    ) {
      const replacement = document.createElement(
        "review-report",
      ) as ReviewReport;
      reportSlot.replaceChildren(replacement);
      replacement.cwd = this._cwd;
      replacement.runId = run.runId;
    }

    const activity = this.root.querySelector(".activity")!;
    let stream = activity.querySelector<AgentStream>("agent-stream");
    if (stream === null || changed) {
      stream = document.createElement("agent-stream") as AgentStream;
      activity.replaceChildren(stream);
    }
    stream.events = run.events;
  }
}

export const defineRunDetail = (): void => {
  if (!customElements.get("run-detail")) {
    customElements.define("run-detail", RunDetail);
  }
};
