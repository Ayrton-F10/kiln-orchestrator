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
  expect(fetchReport).toHaveBeenCalledTimes(2);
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
