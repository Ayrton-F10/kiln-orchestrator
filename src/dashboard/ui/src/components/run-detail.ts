import { statusIconStyles } from "../dashboard-icons.js";
import { mustQuery } from "../dom.js";
import { formatDuration } from "../format-run-time.js";
import type { DashboardRun } from "../types.js";
import { AgentStream, defineAgentStream } from "./agent-stream.js";
import { defineIssueLink } from "./issue-link.js";
import { defineReviewReport, ReviewReport } from "./review-report.js";
import { defineRunChanges, RunChanges } from "./run-changes.js";
import { initialJobState, JOB_STYLES, loadJob } from "./run-detail-job.js";
import type { JobLoader } from "./run-detail-job.js";
import { jobMarkup, overviewMarkup } from "./run-detail-markup.js";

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
  ${JOB_STYLES}
  agent-stream[hidden] { display: none; }
  review-report { margin: 18px 20px; }
  issue-link { display: inline-block; margin-top: 12px; }
  button { color: var(--danger); background: var(--danger-surface); border: 0; border-radius: 7px; font: inherit; font-size: 12px; cursor: pointer; padding: 5px 9px; }
  button:disabled { opacity: .6; cursor: wait; }
  .rerun { color: var(--accent); background: var(--bg); }
  .rerun:hover:enabled { background: var(--hover); }
  .rerun:disabled { opacity: .6; cursor: wait; }
  .rerun-error { color: var(--danger); font-size: 13px; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
`;

export class RunDetail extends HTMLElement {
  rerun?: (runId: string) => Promise<void>;
  abortPending = false;
  job?: JobLoader;
  cwd = "";
  orchestrationTitle: string | undefined;
  private readonly rerunning = new Set<string>();
  private rerunError: { runId: string; message: string } | undefined;
  private readonly jobState = initialJobState();
  private readonly root: ShadowRoot;
  private _run: DashboardRun | null = null;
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
        <div class="job"></div>
        <div class="report"></div>
        <div class="changes"></div>
        <div class="activity"></div>
      </section>`;
    this.root.addEventListener("click", (event) => {
      this.onClick(event);
    });
  }

  private onClick(event: Event): void {
    const run = this._run;
    if (run === null) {
      return;
    }
    const { target } = event;
    if (!(target instanceof HTMLElement)) {
      return;
    }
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
    if (!target.matches(".abort")) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent("abort-run", {
        bubbles: true,
        composed: true,
        detail: { runId: run.runId },
      }),
    );
  }

  connectedCallback(): void {
    this.timer = setInterval(() => {
      this.updateDuration();
    }, 1000);
  }

  disconnectedCallback(): void {
    clearInterval(this.timer);
    this.jobState.abort?.abort();
  }

  get run(): DashboardRun | null {
    return this._run;
  }

  set run(value: DashboardRun | null) {
    const changed = value?.runId !== this._run?.runId;
    const statusChanged = value?.status !== this._run?.status;
    this._run = value;
    if (changed || statusChanged) {
      loadJob({
        state: this.jobState,
        run: value,
        loader: this.job,
        force: changed || statusChanged,
        onUpdate: () => {
          this.render(false);
        },
      });
    }
    this.render(changed);
  }

  private async rerunStep(run: DashboardRun): Promise<void> {
    if (
      this.rerun === undefined ||
      run.status !== "failed" ||
      run.canRerun !== true ||
      this.rerunning.has(run.runId)
    ) {
      return;
    }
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
    if (run === null || duration === null) {
      return;
    }
    const text =
      run.finishedAt !== undefined || run.status === "running"
        ? formatDuration(run.startedAt, run.finishedAt)
        : "—";
    if (duration.textContent !== text) {
      duration.textContent = text;
    }
  }

  private render(changed: boolean): void {
    const run = this._run;
    mustQuery(this.root, ".empty", HTMLElement).hidden = run !== null;
    mustQuery(this.root, ".run", HTMLElement).hidden = run === null;
    if (run === null) {
      this.clearSlots();
      return;
    }
    this.renderOverview(run);
    this.updateDuration();
    this.renderJob();
    this.syncReport(run);
    this.syncChanges(run);
    this.syncActivity(run, changed);
  }

  private clearSlots(): void {
    mustQuery(this.root, ".job", HTMLElement).replaceChildren();
    mustQuery(this.root, ".report", HTMLElement).replaceChildren();
    mustQuery(this.root, ".changes", HTMLElement).replaceChildren();
    mustQuery(this.root, ".activity", HTMLElement).replaceChildren();
  }

  private renderJob(): void {
    const slot = mustQuery(this.root, ".job", HTMLElement);
    const markup = jobMarkup({
      view: this.jobState.view,
      loading: this.jobState.loading,
      error: this.jobState.error,
    });
    if (slot.innerHTML !== markup) {
      slot.innerHTML = markup;
    }
  }

  private renderOverview(run: DashboardRun): void {
    const markup = overviewMarkup(run, {
      orchestrationTitle: this.orchestrationTitle,
      pending: this.rerunning.has(run.runId),
      abortPending: this.abortPending,
      rerunError:
        this.rerunError?.runId === run.runId
          ? this.rerunError.message
          : undefined,
    });
    if (markup !== this.overviewMarkup) {
      mustQuery(this.root, ".overview", HTMLElement).innerHTML = markup;
      this.overviewMarkup = markup;
    }
  }

  private syncReport(run: DashboardRun): void {
    const reportSlot = mustQuery(this.root, ".report", HTMLElement);
    const report = reportSlot.querySelector<ReviewReport>("review-report");
    if (run.reportPath === undefined) {
      report?.remove();
      return;
    }
    if (
      report !== null &&
      report.runId === run.runId &&
      report.cwd === this.cwd
    ) {
      return;
    }
    reportSlot.replaceChildren(document.createElement("review-report"));
    const replacement = mustQuery(reportSlot, "review-report", ReviewReport);
    replacement.cwd = this.cwd;
    replacement.runId = run.runId;
  }

  private syncChanges(run: DashboardRun): void {
    const changesSlot = mustQuery(this.root, ".changes", HTMLElement);
    if (changesSlot.querySelector("run-changes") === null) {
      changesSlot.append(document.createElement("run-changes"));
    }
    mustQuery(changesSlot, "run-changes", RunChanges).select(run, this.cwd);
  }

  private syncActivity(run: DashboardRun, changed: boolean): void {
    const activity = mustQuery(this.root, ".activity", HTMLElement);
    const existing = activity.querySelector<AgentStream>("agent-stream");
    if (existing === null || changed) {
      activity.replaceChildren(document.createElement("agent-stream"));
    }
    const stream = mustQuery(activity, "agent-stream", AgentStream);
    stream.hidden = run.reportPath !== undefined && run.events.length === 0;
    stream.formatReview =
      run.meta?.phase === "reviewer" || run.meta?.phase === "re-reviewer";
    stream.events = run.events;
  }
}

export const defineRunDetail = (): void => {
  if (!customElements.get("run-detail")) {
    customElements.define("run-detail", RunDetail);
  }
};
