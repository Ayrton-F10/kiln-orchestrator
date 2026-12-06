import { dashboardApi } from "../dashboard-url.js";

export interface Finding {
  readonly file: string;
  readonly location: string;
  readonly header: string;
  readonly detail: string;
}

export interface ReportModel {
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
  /** Whether PR-Agent's verdict clears the default policy. */
  readonly approved: boolean;
  /** Whether any part of the diff was skipped. */
  readonly partial: boolean;
}

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};

const asText = (value: unknown): string => {
  if (typeof value === "string") {
    return value.trim();
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "";
};

const asLines = (value: unknown): readonly string[] => {
  if (Array.isArray(value)) {
    return value.map((item) => asText(item)).filter((item) => item.length > 0);
  }
  const text = asText(value);
  return text.length > 0 ? [text] : [];
};

const locationOf = (start: string, end: string): string => {
  if (start === "") {
    return "";
  }
  if (end === "" || end === start) {
    return `:${start}`;
  }
  return `:${start}-${end}`;
};

const findingOf = (value: unknown): Finding => {
  const finding = asRecord(value);
  const start = asText(finding.start_line) || asText(finding.line);
  const end = asText(finding.end_line);
  return {
    file:
      asText(finding.relevant_file) || asText(finding.file) || "unknown file",
    location: locationOf(start, end),
    header: asText(finding.issue_header) || asText(finding.header) || "Finding",
    detail: asText(finding.issue_content) || asText(finding.detail),
  };
};

const isPartial = (
  notReviewed: readonly string[],
  partiallyReviewed: readonly string[],
  failedChunks: number,
): boolean =>
  notReviewed.length > 0 || partiallyReviewed.length > 0 || failedChunks > 0;

const isApproved = (
  skipped: string,
  findings: readonly Finding[],
  security: string,
): boolean =>
  skipped === "" &&
  findings.length === 0 &&
  (security === "" || security.toLowerCase() === "no");

/** Read a PR-Agent JSON report, tolerating the `review` wrapper and snapshots. */
export const reportModel = (input: unknown): ReportModel => {
  const record = asRecord(input);
  const nested = asRecord(record.review);
  const report = Object.keys(nested).length > 0 ? nested : record;
  // `coverage` sits beside `review` in PR-Agent's output, not inside it.
  const coverage = asRecord(report.coverage ?? record.coverage);
  const findingsValue = report.key_issues_to_review ?? report.keyIssues ?? [];
  const skipped = asText(record.review_skipped);
  const security = asText(report.security_concerns ?? report.securityConcerns);
  const findings = Array.isArray(findingsValue)
    ? findingsValue.map((finding) => findingOf(finding))
    : [];
  const notReviewed = asLines(
    coverage.files_not_reviewed ?? report.files_not_reviewed,
  );
  const partiallyReviewed = asLines(coverage.files_partially_reviewed);
  const failedChunks = Number(
    asText(coverage.failed_chunks ?? report.failed_chunks) || "0",
  );
  // Match `reviewPolicy`'s defaults: any finding or security concern blocks;
  // partial coverage is reported but does not block unless configured to.
  const partial = isPartial(notReviewed, partiallyReviewed, failedChunks);
  const approved = isApproved(skipped, findings, security);
  return {
    skipped,
    effort: asText(report["estimated_effort_to_review_[1-5]"]),
    priorityFiles: asLines(report.review_priority_files),
    findings,
    security,
    score: asText(report.score),
    risk: asText(report.risk_level ?? report.riskLevel),
    tests: asText(report.relevant_tests ?? report.tests),
    notReviewed,
    partiallyReviewed,
    failedChunks,
    approved,
    partial,
  };
};

export const reportUrl = (
  runId: string,
  cwd: string,
  json: boolean,
): string => {
  const params = new URLSearchParams();
  if (json) {
    params.set("format", "json");
  }
  if (cwd !== "") {
    params.set("cwd", cwd);
  }
  const query = params.toString();
  return dashboardApi(
    `/api/runs/${encodeURIComponent(runId)}/report${query === "" ? "" : `?${query}`}`,
  );
};

export type LoadedReport =
  | { readonly model: ReportModel; readonly markdown: string | null }
  | { readonly markdown: string };

const requestReport = async (
  url: string,
  signal: AbortSignal,
): Promise<Response> => {
  try {
    return await fetch(url, { signal });
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    throw new Error("Could not reach the dashboard server.", { cause: error });
  }
};

export const readReport = async (
  runId: string,
  cwd: string,
  signal: AbortSignal,
): Promise<LoadedReport> => {
  const response = await requestReport(reportUrl(runId, cwd, true), signal);
  if (response.ok) {
    const payload: unknown = await response.json().catch(() => undefined);
    if (payload !== undefined) {
      // Best effort: the structured model is primary, and the raw report is
      // an optional disclosure.
      const markdown = await requestReport(reportUrl(runId, cwd, false), signal)
        .then((raw) => (raw.ok ? raw.text() : null))
        .catch(() => null);
      return { model: reportModel(payload), markdown };
    }
  }
  const fallback = await requestReport(reportUrl(runId, cwd, false), signal);
  if (fallback.status === 404) {
    throw new Error("The report files are unavailable for this run.");
  }
  if (!fallback.ok) {
    throw new Error(
      `Could not load the review report (HTTP ${fallback.status}).`,
    );
  }
  return { markdown: await fallback.text() };
};
