import { renderReviewText } from "../review-text.js";
import type { Finding, ReportModel } from "./review-report-model.js";

/** Create an element with a class, typed by its tag name. */
export const element = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
): HTMLElementTagNameMap[K] => {
  const created = document.createElement(tag);
  if (className !== "") {
    created.className = className;
  }
  return created;
};

const stat = (label: string, value: string): HTMLSpanElement => {
  const item = element("span", "stat");
  item.append(Object.assign(element("b", ""), { textContent: label }));
  item.append(document.createTextNode(value === "" ? "—" : value));
  return item;
};

const coverageText = (model: ReportModel): string => {
  if (
    model.notReviewed.length === 0 &&
    model.partiallyReviewed.length === 0 &&
    model.failedChunks === 0
  ) {
    return "complete";
  }
  const parts = [
    model.partiallyReviewed.length > 0
      ? `${String(model.partiallyReviewed.length)} partial`
      : "",
    model.notReviewed.length > 0
      ? `${String(model.notReviewed.length)} not reviewed`
      : "",
    model.failedChunks > 0 ? `${String(model.failedChunks)} failed chunks` : "",
  ];
  return parts.filter((value) => value !== "").join(", ");
};

const verdictRow = (model: ReportModel): HTMLDivElement => {
  const row = element("div", "verdict-row");
  const badge = element(
    "span",
    `verdict ${model.approved ? "approved" : "blocked"}`,
  );
  badge.textContent = model.approved ? "Approved" : "Changes requested";
  row.append(badge);
  return row;
};

const stats = (model: ReportModel): HTMLDivElement => {
  const container = element("div", "stats");
  container.append(
    stat("Score", model.score),
    stat("Risk", model.risk),
    stat("Coverage", coverageText(model)),
  );
  if (model.effort !== "") {
    container.append(stat("Review effort", `${model.effort}/5`));
  }
  if (model.tests !== "") {
    container.append(
      stat("Tests", model.tests.toLowerCase() === "no" ? "none" : "yes"),
    );
  }
  if (model.security !== "") {
    container.append(
      stat(
        "Security",
        model.security.toLowerCase() === "no" ? "none" : "concerns",
      ),
    );
  }
  return container;
};

const section = (
  fragment: DocumentFragment,
  title: string,
  text: string,
): void => {
  if (text === "") {
    return;
  }
  const heading = element("h4", "section");
  heading.textContent = title;
  fragment.append(heading, renderReviewText(text));
};

const groupedFindings = (
  findings: readonly Finding[],
): ReadonlyMap<string, readonly Finding[]> => {
  const groups = new Map<string, Finding[]>();
  for (const finding of findings) {
    const list = groups.get(finding.file) ?? [];
    list.push(finding);
    groups.set(finding.file, list);
  }
  return groups;
};

const findingItem = (finding: Finding): HTMLLIElement => {
  const item = element("li", "finding");
  const header = element("div", "finding-header");
  header.append(
    Object.assign(element("strong", ""), { textContent: finding.header }),
    Object.assign(element("span", "location"), {
      textContent: finding.location,
    }),
  );
  item.append(header);
  if (finding.detail !== "") {
    item.append(renderReviewText(finding.detail));
  }
  return item;
};

const findingGroup = (
  file: string,
  findings: readonly Finding[],
): HTMLDivElement => {
  const group = element("div", "finding-group");
  const name = element("div", "finding-file");
  name.textContent = file;
  const list = element("ul", "findings");
  for (const finding of findings) {
    list.append(findingItem(finding));
  }
  group.append(name, list);
  return group;
};

const findings = (fragment: DocumentFragment, model: ReportModel): void => {
  const heading = element("h4", "section");
  heading.textContent =
    model.findings.length === 0
      ? "Findings"
      : `Findings (${String(model.findings.length)})`;
  fragment.append(heading);
  if (model.findings.length === 0) {
    const clean = element("div", "empty");
    clean.textContent = "No code findings reported.";
    fragment.append(clean);
    return;
  }
  const container = element("div", "finding-groups");
  for (const [file, group] of groupedFindings(model.findings)) {
    container.append(findingGroup(file, group));
  }
  fragment.append(container);
};

const fileList = (
  title: string,
  files: readonly string[],
): HTMLElement | null => {
  if (files.length === 0) {
    return null;
  }
  const block = element("div", "coverage-files");
  const heading = element("div", "coverage-title");
  heading.textContent = title;
  const list = element("ul", "");
  for (const file of files) {
    const item = element("li", "");
    item.textContent = file;
    list.append(item);
  }
  block.append(heading, list);
  return block;
};

const coverageDetails = (model: ReportModel): HTMLDetailsElement | null => {
  if (!model.partial) {
    return null;
  }
  const details = element("details", "coverage");
  const summary = element("summary", "");
  summary.textContent = `Coverage · ${coverageText(model)}`;
  details.append(summary);
  const notReviewed = fileList("Not reviewed", model.notReviewed);
  const partial = fileList("Partially reviewed", model.partiallyReviewed);
  if (notReviewed !== null) {
    details.append(notReviewed);
  }
  if (partial !== null) {
    details.append(partial);
  }
  if (model.failedChunks > 0) {
    const failed = element("p", "coverage-failed");
    failed.textContent = `${String(model.failedChunks)} failed chunk(s).`;
    details.append(failed);
  }
  return details;
};

/**
 * PR-Agent's human-readable report opens with a "PR Reviewer Guide" table that
 * duplicates the facts above. Drop it so the disclosure shows only what the
 * structured view does not: the prose review, if any.
 */
const withoutReviewerGuide = (markdown: string): string => {
  const start = markdown.indexOf("## PR Reviewer Guide");
  if (start === -1) {
    return markdown.trim();
  }
  const rest = markdown.slice(start);
  const next = rest.search(/\n## (?!PR Reviewer Guide)/u);
  return `${markdown.slice(0, start)}${next === -1 ? "" : rest.slice(next)}`.trim();
};

const fullReport = (markdown: string | null): HTMLDetailsElement | null => {
  if (markdown === null) {
    return null;
  }
  const body = withoutReviewerGuide(markdown);
  if (body === "") {
    return null;
  }
  const details = element("details", "full-report");
  const summary = element("summary", "");
  summary.textContent = "Full PR-Agent report";
  details.append(summary, renderReviewText(body));
  return details;
};

const facts = (fragment: DocumentFragment, model: ReportModel): void => {
  if (model.priorityFiles.length > 0) {
    section(
      fragment,
      "Priority files",
      model.priorityFiles.map((file) => `- \`${file}\``).join("\n"),
    );
  }
  const security = model.security.toLowerCase();
  if (security !== "" && security !== "no") {
    section(fragment, "Security concerns", model.security);
  }
};

export const renderReportModel = (
  model: ReportModel,
  markdown: string | null,
): HTMLElement => {
  if (model.skipped !== "") {
    const note = element("p", "skipped");
    note.textContent = model.skipped;
    return note;
  }
  const fragment = document.createDocumentFragment();
  fragment.append(verdictRow(model), stats(model));
  facts(fragment, model);
  findings(fragment, model);
  const coverage = coverageDetails(model);
  if (coverage !== null) {
    fragment.append(coverage);
  }
  const report = fullReport(markdown);
  if (report !== null) {
    fragment.append(report);
  }
  const panel = element("div", "");
  panel.append(fragment);
  return panel;
};
