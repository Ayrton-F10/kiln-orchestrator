/*
 * Structured PR-Agent report panel. Every model-provided string is written
 * with textContent, never innerHTML, so a finding cannot inject markup.
 */

const styles = `
  * { box-sizing: border-box; }
  :host { display: block; }
  .panel { border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg-elev); padding: 12px; }
  .heading { font-size: 12px; text-transform: uppercase; letter-spacing: .1em; color: var(--fg-muted); margin: 0 0 10px; }
  .empty { color: var(--fg-muted); font-size: 12px; }
  .stats { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
  .stat { border: 1px solid var(--border); border-radius: 8px; padding: 4px 8px; font-size: 11px; }
  .stat b { color: var(--fg-muted); font-weight: 500; margin-right: 4px; }
  .findings { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
  .finding { border: 1px solid var(--border); border-left: 3px solid var(--danger); border-radius: 8px; padding: 8px 10px; }
  .finding strong { display: block; font-size: 12px; margin-bottom: 2px; }
  .finding .file { color: var(--fg-muted); font-family: var(--mono); font-size: 11px; }
  .finding p { margin: 4px 0 0; font-size: 12px; white-space: pre-wrap; }
  .footer { margin-top: 12px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
  .footer a { color: var(--accent); font-size: 12px; }
  pre { margin: 0; max-height: 420px; overflow: auto; white-space: pre-wrap; font-size: 12px; }
`;

interface Finding {
  readonly file: string;
  readonly location: string;
  readonly header: string;
  readonly detail: string;
}

interface ReportModel {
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
  return `/api/runs/${encodeURIComponent(runId)}/report${query === "" ? "" : `?${query}`}`;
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
  private request = 0;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${styles}</style><section class="panel">
      <h3 class="heading">Review report</h3>
      <div class="content"></div>
    </section>`;
  }

  connectedCallback(): void {
    this.load();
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
    if (this._runId === "") {
      this.model = null;
      this.markdown = null;
      this.error = null;
      this.render();
      return;
    }
    const id = ++this.request;
    this.loading = true;
    this.error = null;
    this.render();
    const jsonUrl = reportUrl(this._runId, this._cwd, true);
    void fetch(jsonUrl)
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
        return reportModel((await response.json()) as unknown);
      })
      .then((model) => {
        if (id !== this.request) return;
        this.model = model;
        this.loading = false;
        this.render();
      })
      .catch(() => {
        void fetch(reportUrl(this._runId, this._cwd, false))
          .then(async (response) => {
            if (!response.ok)
              throw new Error(`HTTP ${String(response.status)}`);
            return response.text();
          })
          .then((text) => {
            if (id !== this.request) return;
            this.markdown = text;
            this.loading = false;
            this.render();
          })
          .catch((error: unknown) => {
            if (id !== this.request) return;
            this.loading = false;
            this.error =
              error instanceof Error ? error.message : "Report unavailable";
            this.render();
          });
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
    if (this.model === null && this.markdown === null) {
      content.append(
        Object.assign(element("div", "empty"), {
          textContent:
            this.error === null
              ? "No review report for this run."
              : `Could not load the review report (${this.error}).`,
        }),
      );
      return;
    }
    if (this.model !== null) {
      content.append(this.renderModel(this.model));
      return;
    }
    const pre = element("pre", "");
    pre.textContent = this.markdown ?? "";
    content.append(pre);
  }

  private renderModel(model: ReportModel): HTMLElement {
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
      stat("Tests", model.tests),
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
    fragment.append(stats);

    if (model.findings.length === 0) {
      const clean = element("div", "empty");
      clean.textContent =
        model.security !== "" && model.security.toLowerCase() !== "no"
          ? `Security concern: ${model.security}`
          : "No blocking findings.";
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
          const detail = element("p", "");
          detail.textContent = finding.detail;
          item.append(detail);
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
