import { renderReviewText, reviewTextStyles } from "../review-text.js";
import { readReport } from "./review-report-model.js";
import type { ReportModel } from "./review-report-model.js";
import { element, renderReportModel } from "./review-report-view.js";

/*
 * Structured PR-Agent report panel. Every model-provided string is written
 * with textContent, never innerHTML, so a finding cannot inject markup.
 */

export { reportModel } from "./review-report-model.js";

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; }
  .panel { overflow-wrap: anywhere; border-radius: var(--radius); background: var(--bg); padding: 16px; }
  .heading { font-size: 16px; margin: 0 0 12px; }
  .section { margin: 16px 0 6px; font-size: 13px; }
  .review-text { font-size: 13px; }
  .skipped { color: var(--fg-muted); margin: 0; }
  .empty { color: var(--fg-muted); font-size: 12px; }
  .load-error { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
  .retry {
    color: var(--fg); background: var(--bg-elev); border: 0; border-radius: 7px;
    padding: 4px 8px; font: inherit; cursor: pointer;
  }
  .retry:hover { background: var(--hover); }
  .retry:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .verdict-row { display: flex; margin-bottom: 10px; }
  .verdict { border-radius: 999px; padding: 3px 10px; font-size: 11px; font-weight: 600; }
  .verdict.approved { color: var(--success); background: var(--bg-elev); }
  .verdict.blocked { color: var(--danger); background: var(--danger-surface); }
  .stats { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
  .stat { background: var(--bg-elev); border-radius: 8px; padding: 4px 8px; font-size: 11px; }
  .stat b { color: var(--fg-muted); font-weight: 500; margin-right: 4px; }
  .finding-groups { display: grid; gap: 10px; }
  .finding-group { background: var(--danger-surface); border-radius: 8px; padding: 8px 10px; }
  .finding-file { color: var(--fg-muted); font-family: var(--mono); font-size: 11px; margin-bottom: 4px; }
  .findings { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
  .finding-header { display: flex; flex-wrap: wrap; gap: 6px; align-items: baseline; }
  .finding-header strong { font-size: 12px; }
  .finding-header .location { color: var(--fg-muted); font-family: var(--mono); font-size: 11px; }
  .finding .review-text { margin-top: 4px; }
  details.coverage, details.full-report { margin-top: 14px; }
  details summary { cursor: pointer; font-size: 12px; color: var(--fg-muted); }
  .coverage-title { font-size: 11px; color: var(--fg-muted); margin-top: 6px; }
  .coverage-files ul { margin: 2px 0 8px; padding-inline-start: 18px; font: 11px var(--mono); }
  .coverage-failed { font-size: 11px; color: var(--fg-muted); }
  ${reviewTextStyles}
`;

const notice = (message: string): HTMLElement => {
  const node = element("div", "empty");
  node.textContent = message;
  return node;
};

const errorView = (message: string): HTMLElement => {
  const container = element("div", "load-error");
  const text = element("span", "empty");
  text.setAttribute("role", "status");
  text.textContent = message;
  const retry = element("button", "retry");
  retry.type = "button";
  retry.textContent = "Retry";
  retry.setAttribute("aria-label", "Retry loading the review report");
  container.append(text, retry);
  return container;
};

export class ReviewReport extends HTMLElement {
  private readonly root: ShadowRoot;
  private _runId = "";
  private _cwd = "";
  private loading = false;
  private error: string | null = null;
  private model: ReportModel | null = null;
  private markdown: string | null = null;
  private request: AbortController | undefined;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style><section class="panel">
      <h3 class="heading">Review report</h3>
      <div class="content"></div>
    </section>`;
    this.root.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.matches(".retry")) {
        this.load();
      }
    });
  }

  connectedCallback(): void {
    if (!this.loading && this.model === null && this.markdown === null) {
      this.load();
    }
  }

  disconnectedCallback(): void {
    this.request?.abort();
    this.loading = false;
  }

  retryIfUnavailable(): void {
    if (this.error !== null && !this.loading) {
      this.load();
    }
  }

  get runId(): string {
    return this._runId;
  }

  set runId(value: string) {
    if (this._runId === value) {
      return;
    }
    this._runId = value;
    this.load();
  }

  get cwd(): string {
    return this._cwd;
  }

  set cwd(value: string) {
    if (this._cwd === value) {
      return;
    }
    this._cwd = value;
    this.load();
  }

  private load(): void {
    this.request?.abort();
    this.model = null;
    this.markdown = null;
    this.error = null;
    this.loading = this._runId !== "";
    this.render();
    if (!this.loading) {
      return;
    }
    const controller = new AbortController();
    this.request = controller;
    void readReport(this._runId, this._cwd, controller.signal)
      .then((report) => {
        if (controller.signal.aborted) {
          return undefined;
        }
        if ("model" in report) {
          this.model = report.model;
        }
        this.markdown = report.markdown;
        this.loading = false;
        this.render();
        return undefined;
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        this.loading = false;
        this.error =
          error instanceof Error
            ? error.message
            : "Could not load the review report.";
        this.render();
      });
  }

  private render(): void {
    const content = this.root.querySelector<HTMLElement>(".content");
    if (content === null) {
      return;
    }
    content.replaceChildren();
    content.append(this.renderContent());
  }

  private renderContent(): HTMLElement {
    if (this.loading) {
      return notice("Loading review report…");
    }
    if (this.error !== null) {
      return errorView(this.error);
    }
    if (this.model !== null) {
      return renderReportModel(this.model, this.markdown);
    }
    if (this.markdown !== null) {
      return renderReviewText(this.markdown);
    }
    return notice("No review report for this run.");
  }
}

export const defineReviewReport = (): void => {
  if (!customElements.get("review-report")) {
    customElements.define("review-report", ReviewReport);
  }
};
