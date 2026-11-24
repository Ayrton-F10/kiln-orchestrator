import { dashboardApi } from "../dashboard-url.js";
/*
 * Structured PR-Agent report panel. Every model-provided string is written
 * with textContent, never innerHTML, so a finding cannot inject markup.
 */

import { renderReviewText, reviewTextStyles } from "../review-text.js";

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
  .stats { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
  .stat { background: var(--bg-elev); border-radius: 8px; padding: 4px 8px; font-size: 11px; }
  .stat b { color: var(--fg-muted); font-weight: 500; margin-right: 4px; }
  .findings { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
  .finding { background: var(--danger-surface); border-radius: 8px; padding: 8px 10px; }
  .finding > strong { display: block; font-size: 12px; margin-bottom: 2px; }
  .finding .file { color: var(--fg-muted); font-family: var(--mono); font-size: 11px; }
  .finding .review-text { margin-top: 8px; }
  .footer { margin-top: 12px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
  .footer a { color: var(--accent); font-size: 12px; }
  ${reviewTextStyles}
`;

interface Finding {
  readonly file: string;
  readonly location: string;
  readonly header: string;
  readonly detail: string;
}

interface ReportModel {
  readonly skipped: string;
  readonly effort: string;
  readonly priorityFiles: readonly string[];
  readonly findings: readonly Finding[];
  readonly security: string;
  readonly score: string;
  readonly risk: string;
  readonly tests: string;
  readonly notReviewed: readonly string[];
  readonly partiallyReviewed: readonly string[];
  readonly failedChunks: number;
}

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};

const asText = (value: unknown): string =>
  typeof value === "string"
    ? value.trim()
    : typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : "";

const asLines = (value: unknown): readonly string[] =>
  Array.isArray(value)
    ? value.map((item) => asText(item)).filter((item) => item.length > 0)
    : asText(value).length > 0
      ? [asText(value)]
      : [];

const findingOf = (value: unknown): Finding => {
  const finding = asRecord(value);
  const start = asText(finding.start_line) || asText(finding.line);
  const end = asText(finding.end_line);
  return {
    file:
      asText(finding.relevant_file) || asText(finding.file) || "unknown file",
    location:
      start === ""
        ? ""
        : end === "" || end === start
          ? `:${start}`
          : `:${start}-${end}`,
    header: asText(finding.issue_header) || asText(finding.header) || "Finding",
    detail: asText(finding.issue_content) || asText(finding.detail),
  };
};

/** Read a PR-Agent JSON report, tolerating the `review` wrapper and snapshots. */
export const reportModel = (input: unknown): ReportModel => {
  const record = asRecord(input);
  const nested = asRecord(record.review);
  const report = Object.keys(nested).length > 0 ? nested : record;
  // `coverage` sits beside `review` in PR-Agent's output, not inside it.
  const coverage = asRecord(report.coverage ?? record.coverage);
  const findingsValue = report.key_issues_to_review ?? report.keyIssues ?? [];
  return {
    skipped: asText(record.review_skipped),
    effort: asText(report["estimated_effort_to_review_[1-5]"]),
    priorityFiles: asLines(report.review_priority_files),
    findings: Array.isArray(findingsValue)
      ? findingsValue.map((finding) => findingOf(finding))
      : [],
    security: asText(report.security_concerns ?? report.securityConcerns),
    score: asText(report.score),
    risk: asText(report.risk_level ?? report.riskLevel),
    tests: asText(report.relevant_tests ?? report.tests),
    notReviewed: asLines(
      coverage.files_not_reviewed ?? report.files_not_reviewed,
    ),
    partiallyReviewed: asLines(coverage.files_partially_reviewed),
    failedChunks: Number(
      asText(coverage.failed_chunks ?? report.failed_chunks) || "0",
    ),
  };
};

const reportUrl = (runId: string, cwd: string, json: boolean): string => {
  const params = new URLSearchParams();
  if (json) params.set("format", "json");
  if (cwd !== "") params.set("cwd", cwd);
  const query = params.toString();
  return dashboardApi(
    `/api/runs/${encodeURIComponent(runId)}/report${query === "" ? "" : `?${query}`}`,
  );
};

type LoadedReport =
  | { readonly model: ReportModel }
  | { readonly markdown: string };

const requestReport = async (
  url: string,
  signal: AbortSignal,
): Promise<Response> => {
  try {
    return await fetch(url, { signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error("Could not reach the dashboard server.");
  }
};

const readReport = async (
  runId: string,
  cwd: string,
  signal: AbortSignal,
): Promise<LoadedReport> => {
  const response = await requestReport(reportUrl(runId, cwd, true), signal);
  if (response.ok) {
    const payload: unknown = await response.json().catch(() => undefined);
    if (payload !== undefined) return { model: reportModel(payload) };
  }
  const fallback = await requestReport(reportUrl(runId, cwd, false), signal);
  if (fallback.status === 404)
    throw new Error("The report files are unavailable for this run.");
  if (!fallback.ok)
    throw new Error(
      `Could not load the review report (HTTP ${fallback.status}).`,
    );
  return { markdown: await fallback.text() };
};

const element = <T extends HTMLElement>(tag: string, className: string): T => {
  const created = document.createElement(tag) as T;
  if (className !== "") created.className = className;
  return created;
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
      if ((event.target as HTMLElement).matches(".retry")) this.load();
    });
  }

  connectedCallback(): void {
    if (!this.loading && this.model === null && this.markdown === null)
      this.load();
  }

  disconnectedCallback(): void {
    this.request?.abort();
    this.loading = false;
  }

  retryIfUnavailable(): void {
    if (this.error !== null && !this.loading) this.load();
  }

  get runId(): string {
    return this._runId;
  }

  set runId(value: string) {
    if (this._runId === value) return;
    this._runId = value;
    this.load();
  }

  get cwd(): string {
    return this._cwd;
  }

  set cwd(value: string) {
    if (this._cwd === value) return;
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
    if (!this.loading) return;
    const controller = new AbortController();
    this.request = controller;
    void readReport(this._runId, this._cwd, controller.signal)
      .then((report) => {
        if (controller.signal.aborted) return;
        if ("model" in report) this.model = report.model;
        else this.markdown = report.markdown;
        this.loading = false;
        this.render();
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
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
    if (content === null) return;
    content.replaceChildren();
    if (this.loading) {
      content.append(
        Object.assign(element("div", "empty"), {
          textContent: "Loading review report…",
        }),
      );
      return;
    }
    if (this.error !== null) {
      const notice = element("div", "load-error");
      const message = element("span", "empty");
      message.setAttribute("role", "status");
      message.textContent = this.error;
      const retry = element<HTMLButtonElement>("button", "retry");
      retry.type = "button";
      retry.textContent = "Retry";
      retry.setAttribute("aria-label", "Retry loading the review report");
      notice.append(message, retry);
      content.append(notice);
      return;
    }
    if (this.model === null && this.markdown === null) {
      const empty = element("div", "empty");
      empty.textContent = "No review report for this run.";
      content.append(empty);
      return;
    }
    if (this.model !== null) {
      content.append(this.renderModel(this.model));
      return;
    }
    content.append(renderReviewText(this.markdown ?? ""));
  }

  private renderModel(model: ReportModel): HTMLElement {
    if (model.skipped !== "") {
      const note = element<HTMLParagraphElement>("p", "skipped");
      note.textContent = model.skipped;
      return note;
    }
    const fragment = document.createDocumentFragment();
    const stats = element("div", "stats");
    const stat = (label: string, value: string): HTMLSpanElement => {
      const item = element("span", "stat");
      item.append(Object.assign(element("b", ""), { textContent: label }));
      item.append(document.createTextNode(value === "" ? "—" : value));
      return item;
    };
    stats.append(
      stat("Score", model.score),
      stat("Risk", model.risk),

      stat(
        "Coverage",
        model.notReviewed.length === 0 &&
          model.partiallyReviewed.length === 0 &&
          model.failedChunks === 0
          ? "complete"
          : [
              model.partiallyReviewed.length > 0
                ? `${String(model.partiallyReviewed.length)} partial`
                : "",
              model.notReviewed.length > 0
                ? `${String(model.notReviewed.length)} not reviewed`
                : "",
              model.failedChunks > 0
                ? `${String(model.failedChunks)} failed chunks`
                : "",
            ]
              .filter((value) => value !== "")
              .join(", "),
      ),
    );
    if (model.effort !== "")
      stats.append(stat("Review effort", `${model.effort}/5`));
    fragment.append(stats);

    const section = (title: string, text: string): void => {
      if (text === "") return;
      const heading = element("h4", "section");
      heading.textContent = title;
      fragment.append(heading, renderReviewText(text));
    };
    section(
      "Tests",
      model.tests.toLowerCase() === "no"
        ? "No relevant tests identified."
        : model.tests,
    );
    if (model.priorityFiles.length > 0) {
      section(
        "Priority files",
        model.priorityFiles.map((file) => `- \`${file}\``).join("\n"),
      );
    }
    const security = model.security.toLowerCase();
    if (security !== "" && security !== "no")
      section("Security concerns", model.security);
    const heading = element("h4", "section");
    heading.textContent = "Findings";
    fragment.append(heading);

    if (model.findings.length === 0) {
      const clean = element("div", "empty");
      clean.textContent = "No code findings reported.";
      fragment.append(clean);
    } else {
      const list = element("ul", "findings");
      for (const finding of model.findings) {
        const item = element("li", "finding");
        const header = element("strong", "");
        header.textContent = finding.header;
        const file = element("div", "file");
        file.textContent = `${finding.file}${finding.location}`;
        item.append(header, file);
        if (finding.detail !== "") {
          item.append(renderReviewText(finding.detail));
        }
        list.append(item);
      }
      fragment.append(list);
    }

    const footer = element("div", "footer");
    if (model.notReviewed.length > 0) {
      const notReviewed = element("span", "empty");
      notReviewed.textContent = `Not reviewed: ${model.notReviewed.join(", ")}`;
      footer.append(notReviewed);
    }
    const link = element<HTMLAnchorElement>("a", "");
    link.href = reportUrl(this._runId, this._cwd, false);
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = "Open full report";
    footer.append(link);
    fragment.append(footer);

    const panel = element("div", "");
    panel.append(fragment);
    return panel;
  }
}

export const defineReviewReport = (): void => {
  if (!customElements.get("review-report")) {
    customElements.define("review-report", ReviewReport);
  }
};
