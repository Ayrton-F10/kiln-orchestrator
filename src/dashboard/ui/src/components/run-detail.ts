import { statusBadge, statusIconStyles } from "../dashboard-icons.js";
import { formatDuration, formatRunDate } from "../format-run-time.js";
import { PHASE_LABEL } from "../group-runs.js";
import {
  diagnosticSummary,
  orchestrationTitle,
} from "../orchestration-presentation.js";
import type { DashboardRun } from "../types.js";
import { type AgentStream, defineAgentStream } from "./agent-stream.js";
import { defineIssueLink } from "./issue-link.js";
import { defineReviewReport, type ReviewReport } from "./review-report.js";
import { defineRunChanges, type RunChanges } from "./run-changes.js";

const styles = `
  ${statusIconStyles}
  * { box-sizing: border-box; }
  :host { display: block; min-width: 0; }
  .panel { border-radius: 14px; background: var(--bg-elev); }
  .overview { padding: clamp(16px, 2.4vw, 26px); }
  .overview[hidden], .panel[hidden], .empty[hidden] { display: none; }
  .title { font-size: clamp(23px, 3vw, 30px); letter-spacing: -.035em; line-height: 1.16; margin: 0; overflow-wrap: anywhere; }
  .back { color: var(--accent); background: transparent; padding: 0; margin-bottom: 12px; }
  .back:hover { text-decoration: underline; }
  .context, .empty { color: var(--fg-muted); font-size: 13px; }
  .context { margin: 5px 0 0; overflow-wrap: anywhere; }
  .heading { display: flex; align-items: start; justify-content: space-between; gap: 12px; }
  .facts { display: flex; flex-wrap: wrap; gap: 10px 28px; margin: 18px 0 0; }
  .facts div { min-width: 80px; }
  .facts dt { color: var(--fg-muted); font-size: 11px; margin-bottom: 3px; }
  .facts dd { margin: 0; font-size: 13px; font-weight: 550; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  .facts code { font: 12px var(--mono); }
  .empty { margin: 0; padding: 36px 24px; text-align: center; }
  .error {
    border-radius: 8px; background: var(--danger-surface);
    color: var(--danger); font-size: 13px; overflow-wrap: anywhere; margin: 16px 0 0; padding: 10px 12px;
  }
  .error p { margin: 0; }
  .error details { color: var(--fg-muted); margin-top: 6px; }
  .error summary { cursor: pointer; }
  .error pre { color: var(--fg); font: 12px/1.5 var(--mono); margin: 8px 0 0; white-space: pre-wrap; }
  agent-stream[hidden] { display: none; }
  review-report { margin: 18px 20px; }
  issue-link { display: inline-block; margin-top: 12px; }
  button { color: var(--danger); background: var(--danger-surface); border: 0; border-radius: 7px; font: inherit; font-size: 12px; cursor: pointer; padding: 5px 9px; }
  .rerun { color: var(--accent); background: var(--bg); }
  .rerun:hover:enabled { background: var(--hover); }
  .rerun:disabled { opacity: .6; cursor: wait; }
  .rerun-error { color: var(--danger); font-size: 13px; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
`;

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export class RunDetail extends HTMLElement {
  rerun?: (runId: string) => Promise<void>;
  private readonly rerunning = new Set<string>();
  private rerunError: { runId: string; message: string } | undefined;
  private readonly root: ShadowRoot;
  private _run: DashboardRun | null = null;
  private _cwd = "";
  private _orchestrationTitle: string | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private overviewMarkup = "";

  constructor() {
    super();
    defineAgentStream();
    defineIssueLink();
    defineReviewReport();
    defineRunChanges();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style>
      <section class="panel empty">Select a run to see its details and activity.</section>
      <section class="panel run" aria-label="Selected run" hidden>
        <div class="overview"></div>
        <div class="report"></div>
        <div class="changes"></div>
        <div class="activity"></div>
      </section>`;
    this.root.addEventListener("click", (event) => {
      const run = this._run;
      if (run === null) return;
      const target = event.target as HTMLElement;
      if (target.matches(".back") && run.meta !== undefined) {
        this.dispatchEvent(
          new CustomEvent("select-orchestration", {
            bubbles: true,
            composed: true,
            detail: { orchestrationId: run.meta.orchestrationId },
          }),
        );
        return;
      }
      if (target.matches(".rerun")) {
        void this.rerunStep(run);
        return;
      }
      if (!target.matches(".abort")) return;
      this.dispatchEvent(
        new CustomEvent("abort-run", {
          bubbles: true,
          composed: true,
          detail: { runId: run.runId },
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

  set orchestrationTitle(value: string | undefined) {
    this._orchestrationTitle = value;
  }

  private async rerunStep(run: DashboardRun): Promise<void> {
    if (
      this.rerun === undefined ||
      run.status !== "failed" ||
      run.canRerun !== true ||
      this.rerunning.has(run.runId)
    )
      return;
    this.rerunning.add(run.runId);
    this.rerunError = undefined;
    this.render(false);
    try {
      await this.rerun(run.runId);
    } catch (error) {
      this.rerunError = {
        runId: run.runId,
        message: error instanceof Error ? error.message : String(error),
      };
    } finally {
      this.rerunning.delete(run.runId);
      this.render(false);
    }
  }

  retryReviewReport(): void {
    this.root
      .querySelector<ReviewReport>("review-report")
      ?.retryIfUnavailable();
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
      this.root.querySelector(".changes")!.replaceChildren();
      this.root.querySelector(".activity")!.replaceChildren();
      return;
    }
    const issue = run.issue;
    const meta = run.meta;
    const name =
      this._orchestrationTitle ??
      (meta === undefined
        ? undefined
        : orchestrationTitle(meta.orchestrationName, []));
    const title = meta?.taskTitle ?? name ?? run.label;
    const error = run.error === undefined ? "" : diagnosticSummary(run.error);
    const context =
      meta === undefined
        ? ""
        : [
            meta.taskTitle === undefined ? undefined : name,
            PHASE_LABEL[meta.phase],
            meta.wave === undefined ? undefined : `Wave ${meta.wave}`,
          ]
            .filter(Boolean)
            .join(" · ");
    const pending = this.rerunning.has(run.runId);
    const markup = `
      ${meta === undefined ? "" : '<button class="back" type="button">‹ Orchestration overview</button>'}
      <div class="heading">
        <h2 class="title">${escapeHtml(title)}</h2>
        ${statusBadge(run.status)}
      </div>
      ${context === "" ? "" : `<p class="context">${escapeHtml(context)}</p>`}
      <dl class="facts">
        <div><dt>Run ID</dt><dd><code>${escapeHtml(run.displayId ?? run.runId)}</code></dd></div>
        <div><dt>Started</dt><dd><time datetime="${escapeHtml(run.startedAt)}">${formatRunDate(run.startedAt)}</time></dd></div>
        <div><dt>Duration</dt><dd class="duration"></dd></div>
        <div><dt>Iteration</dt><dd>${run.iteration}</dd></div>
        <div><dt>Workspace</dt><dd>${escapeHtml(run.workspaceName ?? "Working copy")}</dd></div>
        ${run.status === "running" ? '<div><button class="abort" type="button">Abort run</button></div>' : ""}
        ${run.status === "failed" && run.canRerun === true ? `<div><button class="rerun" type="button" ${pending ? "disabled" : ""}>${pending ? "Starting…" : "Rerun step"}</button></div>` : ""}
      </dl>
      ${this.rerunError?.runId === run.runId ? `<p class="rerun-error" role="alert">${escapeHtml(this.rerunError.message)}</p>` : ""}
      ${
        run.error === undefined
          ? ""
          : `<div class="error"><p>${escapeHtml(error)}</p>${
              error === run.error
                ? ""
                : `<details><summary>Technical details</summary><pre>${escapeHtml(run.error)}</pre></details>`
            }</div>`
      }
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

    const changesSlot = this.root.querySelector(".changes")!;
    let changes = changesSlot.querySelector<RunChanges>("run-changes");
    if (changes === null) {
      changes = document.createElement("run-changes") as RunChanges;
      changesSlot.append(changes);
    }
    changes.select(run, this._cwd);

    const activity = this.root.querySelector(".activity")!;
    let stream = activity.querySelector<AgentStream>("agent-stream");
    if (stream === null || changed) {
      stream = document.createElement("agent-stream") as AgentStream;
      activity.replaceChildren(stream);
    }
    stream.hidden = run.reportPath !== undefined && run.events.length === 0;
    stream.formatReview =
      meta?.phase === "reviewer" || meta?.phase === "re-reviewer";
    stream.events = run.events;
  }
}

export const defineRunDetail = (): void => {
  if (!customElements.get("run-detail")) {
    customElements.define("run-detail", RunDetail);
  }
};
