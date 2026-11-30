/**
 * PR-Agent's report shape and the pure review verdict.
 *
 * Everything here is free of I/O and process state: the runner parses a report
 * into these types and {@link reviewPolicy} turns it into the verdict the fix
 * pass and the final task result consume.
 */

/** One finding from PR-Agent's `key_issues_to_review` list. */
export interface PrAgentFinding {
  readonly relevant_file?: string;
  readonly file?: string;
  readonly issue_header?: string;
  readonly header?: string;
  readonly issue_content?: string;
  readonly detail?: string;
  readonly start_line?: number | string;
  readonly end_line?: number | string;
  readonly line?: number | string;
}

/** Coverage information attached by PR-Agent when parts of a diff were skipped. */
export interface PrAgentCoverage {
  readonly files_not_reviewed?: readonly string[];
  readonly files_partially_reviewed?: readonly string[];
  readonly failed_chunks?: number | string;
}

/**
 * The structured PR-Agent report. Both the raw snake_case JSON and the
 * `{"review": {...}}` wrapper are accepted; `reviewPolicy` normalises either.
 */
export interface PrAgentReport {
  readonly review_skipped?: string;
  readonly review?: PrAgentReport;
  readonly key_issues_to_review?: readonly PrAgentFinding[];
  readonly keyIssues?: readonly PrAgentFinding[];
  readonly security_concerns?: unknown;
  readonly securityConcerns?: unknown;
  readonly score?: number | string;
  readonly risk_level?: string;
  readonly riskLevel?: string;
  readonly relevant_tests?: unknown;
  readonly tests?: unknown;
  readonly review_priority_files?: readonly string[];
  readonly coverage?: PrAgentCoverage;
  readonly files_not_reviewed?: readonly string[];
  readonly failed_chunks?: number | string;
}

/** Knobs for the review verdict. All defaults block on real problems. */
export interface ReviewPolicyConfig {
  /** Block when `key_issues_to_review` is non-empty. Default: true. */
  readonly blockOnKeyIssues?: boolean;
  /** Block when `security_concerns` is anything other than "no". Default: true. */
  readonly blockOnSecurityConcerns?: boolean;
  /** Also block when coverage is partial. Default: false. */
  readonly blockOnPartial?: boolean;
  /** Optional minimum score required to approve. */
  readonly minScore?: number;
}

/** The verdict consumed by the fix pass and the final task result. */
export interface ReviewPolicy {
  readonly approved: boolean;
  /** Findings formatted as actionable lines for the fixer prompt. */
  readonly findings: readonly string[];
  readonly partial: boolean;
  readonly score: number | undefined;
  readonly risk: string | undefined;
  readonly tests: string | undefined;
}

interface NormalizedCoverage {
  readonly files_not_reviewed: readonly string[];
  readonly files_partially_reviewed: readonly string[];
  readonly failed_chunks: number;
}

interface NormalizedReport {
  readonly findings: readonly PrAgentFinding[];
  readonly security: unknown;
  readonly score: number | undefined;
  readonly risk: string | undefined;
  readonly tests: string | undefined;
  readonly coverage: NormalizedCoverage;
}

/** Any parsed JSON object is a report; every field is read defensively. */
const isJsonObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isReportObject = (value: unknown): value is PrAgentReport =>
  isJsonObject(value);

const isFindingObject = (value: unknown): value is PrAgentFinding =>
  isJsonObject(value);

/** Accept a decoded JSON value as a report, treating scalars as empty. */
export const asPrAgentReport = (value: unknown): PrAgentReport =>
  isReportObject(value) ? value : {};

const asRecord = (value: unknown): Record<string, unknown> => {
  if (!isJsonObject(value)) {
    return {};
  }
  return Object.fromEntries(Object.entries(value));
};

const asText = (value: unknown): string => {
  if (typeof value === "string") {
    return value.trim();
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "";
};

const asNumber = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
};

const asLines = (value: unknown): readonly string[] => {
  if (Array.isArray(value)) {
    return value.map((item) => asText(item)).filter((item) => item.length > 0);
  }
  const text = asText(value);
  return text.length > 0 ? [text] : [];
};

const normalizeReport = (input: PrAgentReport): NormalizedReport => {
  // PR-Agent's JSON output nests the review under `review`; accept both shapes.
  const record = asRecord(input);
  const nested = asRecord(record.review);
  const report = Object.keys(nested).length > 0 ? nested : record;
  // `coverage` sits beside `review` in PR-Agent's output, not inside it.
  const coverage = asRecord(report.coverage ?? record.coverage);
  const findingsValue = report.key_issues_to_review ?? report.keyIssues ?? [];
  return {
    findings: Array.isArray(findingsValue)
      ? findingsValue.map((finding) =>
          isFindingObject(finding) ? finding : {},
        )
      : [],
    security: report.security_concerns ?? report.securityConcerns,
    score: asNumber(report.score),
    risk: asText(report.risk_level ?? report.riskLevel) || undefined,
    tests: asText(report.relevant_tests ?? report.tests) || undefined,
    coverage: {
      files_not_reviewed: asLines(
        coverage.files_not_reviewed ?? report.files_not_reviewed,
      ),
      files_partially_reviewed: asLines(
        coverage.files_partially_reviewed ?? report.files_partially_reviewed,
      ),
      failed_chunks:
        asNumber(coverage.failed_chunks ?? report.failed_chunks) ?? 0,
    },
  };
};

/** PR-Agent writes "No" when there are no security concerns. */
export const hasSecurityConcerns = (value: unknown): boolean => {
  if (value === undefined || value === null || value === false) {
    return false;
  }
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    return text !== "" && text !== "no";
  }
  return true;
};

/** `:12`, `:12-14`, or nothing when no line was reported. */
const formatLocation = (start: string, end: string): string => {
  if (start.length === 0) {
    return "";
  }
  if (end.length === 0 || end === start) {
    return `:${start}`;
  }
  return `:${start}-${end}`;
};

const formatFinding = (finding: PrAgentFinding): string => {
  const file =
    asText(finding.relevant_file) || asText(finding.file) || "unknown file";
  const start = asText(finding.start_line) || asText(finding.line);
  const end = asText(finding.end_line) || start;
  const header =
    asText(finding.issue_header) || asText(finding.header) || "Finding";
  const detail = asText(finding.issue_content) || asText(finding.detail);
  const suffix = detail.length > 0 ? `: ${detail}` : "";
  return `- ${file}${formatLocation(start, end)} — ${header}${suffix}`;
};

/**
 * Pure verdict function. By design, any structured finding or security concern
 * blocks approval; partial coverage is reported but does not block unless the
 * caller opts in.
 */
export const reviewPolicy = (
  report: PrAgentReport,
  config: ReviewPolicyConfig = {},
): ReviewPolicy => {
  const normalized = normalizeReport(report);
  const findings = normalized.findings.map(formatFinding);
  const badSecurity = hasSecurityConcerns(normalized.security);
  const partial =
    normalized.coverage.files_not_reviewed.length > 0 ||
    normalized.coverage.files_partially_reviewed.length > 0 ||
    normalized.coverage.failed_chunks > 0;
  const blockedByFindings =
    findings.length > 0 && config.blockOnKeyIssues !== false;
  const blockedBySecurity =
    badSecurity && config.blockOnSecurityConcerns !== false;
  const blockedByPartial = partial && config.blockOnPartial === true;
  const blockedByScore =
    config.minScore !== undefined &&
    (normalized.score === undefined || normalized.score < config.minScore);

  return {
    approved: !(
      report.review_skipped !== undefined ||
      blockedByFindings ||
      blockedBySecurity ||
      blockedByPartial ||
      blockedByScore
    ),
    findings,
    partial,
    score: normalized.score,
    risk: normalized.risk,
    tests: normalized.tests,
  };
};

const coverageNotes = (coverage: NormalizedCoverage): readonly string[] => {
  const parts: string[] = [];
  if (coverage.files_partially_reviewed.length > 0) {
    parts.push(
      `partially reviewed: ${coverage.files_partially_reviewed.join(", ")}`,
    );
  }
  if (coverage.files_not_reviewed.length > 0) {
    parts.push(`not reviewed: ${coverage.files_not_reviewed.join(", ")}`);
  }
  if (coverage.failed_chunks > 0) {
    parts.push(`${String(coverage.failed_chunks)} failed chunk(s)`);
  }
  return parts;
};

/** Feedback injected into the fixer prompt, including non-finding blockers. */
export const formatReviewFeedback = (
  report: PrAgentReport,
  policy: ReviewPolicy,
): string => {
  const lines = [...policy.findings];
  const normalized = normalizeReport(report);
  if (hasSecurityConcerns(normalized.security)) {
    lines.push(
      `- Security concern: ${asText(normalized.security) || "reported"}`,
    );
  }
  if (policy.partial) {
    lines.push(
      `- Partial review: ${coverageNotes(normalized.coverage).join("; ")}`,
    );
  }
  return lines.length > 0
    ? lines.join("\n")
    : "- No actionable findings were reported.";
};
