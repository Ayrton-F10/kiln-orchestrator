import type { ListedIssue } from "../types.js";

/** The issue number shown on a row and used as a fallback run name. */
export const issueNumber = (ref: string): string => {
  const hash = ref.lastIndexOf("#");
  return hash === -1 ? ref : ref.slice(hash + 1);
};

/** A run name derived from the issue's title, with the issue number behind it. */
export const issueSlug = (issue: ListedIssue): string => {
  const slug = issue.title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "")
    .slice(0, 60)
    .replaceAll(/-+$/gu, "");
  return slug === "" ? `issue-${issueNumber(issue.ref)}` : slug;
};

/** The prompt prefill: title heading, URL, then the body. */
export const issuePrompt = (issue: ListedIssue): string =>
  `# ${issue.title}\n\n${issue.url}\n\n${issue.body ?? ""}`.trimEnd();
