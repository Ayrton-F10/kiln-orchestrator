export const orchestrationTitle = (
  name: string,
  tasks: readonly { title: string }[],
): string => {
  // Dashboard launches without a title used to inherit the generated task filename.
  if (!/^orchestrate-\d{13}$/u.test(name)) {
    return name;
  }
  const first = tasks[0]?.title.trim();
  if (!first) {
    return "Untitled orchestration";
  }
  return tasks.length === 1 ? first : `${first} + ${tasks.length - 1} more`;
};

export const diagnosticSummary = (value: string): string => {
  if (/No diff content received \(empty stdin\/file\)/iu.test(value)) {
    return "There were no changes for PR-Agent to review.";
  }
  // Older review failures embedded the whole shell invocation between these markers.
  const legacyDetails =
    /^PR-Agent review failed: [^\n]*?--diff-file[\s\S]*?\sfailed:\s*(?<details>[\s\S]+)$/u.exec(
      value,
    );
  const first =
    (legacyDetails?.groups?.["details"] ?? value)
      .split("\n")
      .find((line) => line.trim() !== "")
      ?.trim()
      .replace(/^[-*]\s+/u, "") ?? "";
  if (first.includes("--diff-file") || first.includes("--plain_diff.")) {
    return "PR-Agent could not produce a review report.";
  }
  return first.length > 180 ? `${first.slice(0, 179)}…` : first;
};
