import { afterEach, expect, test, vi } from "vitest";
import { defineReviewReport, ReviewReport } from "./review-report.js";

defineReviewReport();

const createReport = (): ReviewReport => {
  const element = document.createElement("review-report");
  if (!(element instanceof ReviewReport)) {
    throw new TypeError("review-report is not defined");
  }
  return element;
};

const shadowRootOf = (element: HTMLElement): ShadowRoot => {
  const root = element.shadowRoot;
  if (root === null) {
    throw new Error("missing shadow root");
  }
  return root;
};

afterEach(() => vi.unstubAllGlobals());

test("explains a lost connection and retries the review without changing selection", async () => {
  const fetchReport = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(Response.json({ review: { score: 91 } }));
  vi.stubGlobal("fetch", fetchReport);
  const report = createReport();
  report.cwd = "/projects/repo with spaces";
  report.runId = "orchestration:reviewer:task";
  const root = shadowRootOf(report);

  await expect
    .poll(() => root.querySelector(".content")?.textContent)
    .toContain("Could not reach the dashboard server");
  expect(fetchReport).toHaveBeenCalledTimes(1);

  root.querySelector<HTMLButtonElement>("button.retry")?.click();
  await expect
    .poll(() => root.querySelector(".content")?.textContent)
    .toContain("91");
  expect(fetchReport).toHaveBeenCalledTimes(3);
  expect(fetchReport.mock.calls[1]?.[0]).toBe(
    "/api/runs/orchestration%3Areviewer%3Atask/report?format=json&cwd=%2Fprojects%2Frepo+with+spaces",
  );
});

test("loads a Markdown report when the connection returns and JSON is unavailable", async () => {
  const fetchReport = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(new Response("", { status: 404 }))
    .mockResolvedValueOnce(
      new Response("## Review findings\n\n- No findings."),
    );
  vi.stubGlobal("fetch", fetchReport);
  const report = createReport();
  report.runId = "orchestration:reviewer:task";
  const root = shadowRootOf(report);

  await expect
    .poll(() => root.querySelector(".content")?.textContent)
    .toContain("Could not reach the dashboard server");
  report.retryIfUnavailable();
  await expect
    .poll(() => root.querySelector(".review-text h4")?.textContent)
    .toBe("Review findings");
  expect(root.querySelector(".review-text li")?.textContent).toBe(
    "No findings.",
  );
  expect(fetchReport).toHaveBeenCalledTimes(3);
});

test("renders a verdict, findings grouped by file and coverage", async () => {
  const fetchReport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        review: {
          score: 72,
          risk_level: "high",
          "estimated_effort_to_review_[1-5]": 2,
          relevant_tests: "Yes",
          security_concerns: "No",
          key_issues_to_review: [
            {
              relevant_file: "src/a.ts",
              start_line: 12,
              end_line: 14,
              issue_header: "Bad thing",
              issue_content: "Fix **this**.",
            },
          ],
        },
        coverage: { files_not_reviewed: ["src/b.ts"] },
      }),
    )
    .mockResolvedValueOnce(
      new Response(
        "## PR Reviewer Guide 🔍\n\n<table><tr><td>guide</td></tr></table>\n\n## PR Review\n\n- Fix it.",
      ),
    );
  vi.stubGlobal("fetch", fetchReport);
  const report = createReport();
  report.runId = "orchestration:reviewer:task";
  const root = shadowRootOf(report);

  await expect
    .poll(() => root.querySelector(".verdict")?.textContent)
    .toBe("Changes requested");
  expect(root.querySelector(".finding-file")?.textContent).toBe("src/a.ts");
  expect(root.querySelector(".finding-header strong")?.textContent).toBe(
    "Bad thing",
  );
  expect(root.querySelector(".finding-header .location")?.textContent).toBe(
    ":12-14",
  );
  expect(root.querySelector(".coverage summary")?.textContent).toContain(
    "not reviewed",
  );
  expect(root.querySelector(".coverage")?.textContent).toContain("src/b.ts");
  expect(root.querySelector(".full-report")?.textContent).toContain(
    "PR Review",
  );
  expect(root.querySelector(".full-report")?.textContent).not.toContain(
    "PR Reviewer Guide",
  );
});

test("says approved when there are no findings or security concerns", async () => {
  const fetchReport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        review: {
          score: 92,
          risk_level: "low",
          relevant_tests: "Yes",
          security_concerns: "No",
          key_issues_to_review: [],
        },
      }),
    )
    .mockResolvedValueOnce(new Response(""));
  vi.stubGlobal("fetch", fetchReport);
  const report = createReport();
  report.runId = "orchestration:reviewer:task";
  const root = shadowRootOf(report);

  await expect
    .poll(() => root.querySelector(".verdict")?.textContent)
    .toBe("Approved");
  expect(root.querySelector(".finding-groups")).toBeNull();
  expect(root.querySelector(".full-report")).toBeNull();
});
