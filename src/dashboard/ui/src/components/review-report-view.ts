import { renderReviewText } from "../review-text.js";
import type { Finding, ReportModel } from "./review-report-model.js";
import { reportUrl } from "./review-report-model.js";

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

const findingItem = (finding: Finding): HTMLLIElement => {
  const item = element("li", "finding");
  const header = element("strong", "");
  header.textContent = finding.header;
  const file = element("div", "file");
  file.textContent = `${finding.file}${finding.location}`;
  item.append(header, file);
  if (finding.detail !== "") {
    item.append(renderReviewText(finding.detail));
  }
  return item;
};

const findings = (fragment: DocumentFragment, model: ReportModel): void => {
  const heading = element("h4", "section");
  heading.textContent = "Findings";
  fragment.append(heading);
  if (model.findings.length === 0) {
    const clean = element("div", "empty");
    clean.textContent = "No code findings reported.";
    fragment.append(clean);
    return;
  }
  const list = element("ul", "findings");
  for (const finding of model.findings) {
    list.append(findingItem(finding));
  }
  fragment.append(list);
};

const footer = (model: ReportModel, url: string): HTMLDivElement => {
  const container = element("div", "footer");
  if (model.notReviewed.length > 0) {
    const notReviewed = element("span", "empty");
    notReviewed.textContent = `Not reviewed: ${model.notReviewed.join(", ")}`;
    container.append(notReviewed);
  }
  const link = element("a", "");
  link.href = url;
  link.target = "_blank";
  link.rel = "noreferrer";
  link.textContent = "Open full report";
  container.append(link);
  return container;
};

export const renderReportModel = (
  model: ReportModel,
  runId: string,
  cwd: string,
): HTMLElement => {
  if (model.skipped !== "") {
    const note = element("p", "skipped");
    note.textContent = model.skipped;
    return note;
  }
  const fragment = document.createDocumentFragment();
  fragment.append(stats(model));
  section(
    fragment,
    "Tests",
    model.tests.toLowerCase() === "no"
      ? "No relevant tests identified."
      : model.tests,
  );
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
  findings(fragment, model);
  fragment.append(footer(model, reportUrl(runId, cwd, false)));
  const panel = element("div", "");
  panel.append(fragment);
  return panel;
};
