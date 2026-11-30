import { afterEach, expect, it, vi } from "vitest";
import { defineReviewReport, type ReviewReport } from "./review-report.js";

defineReviewReport();

afterEach(() => vi.unstubAllGlobals());

it("explains a lost connection and retries the review without changing selection", async () => {
  let offline = true;
  const fetchReport = vi.fn(async (_url: string) => {
    if (offline) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify({ review: { score: 91 } }));
  });
  vi.stubGlobal("fetch", fetchReport);
  const report = document.createElement("review-report") as ReviewReport;
  report.cwd = "/projects/repo with spaces";
  report.runId = "orchestration:reviewer:task";
  const root = report.shadowRoot!;

  await expect
    .poll(() => root.querySelector(".content")?.textContent)
    .toContain("Could not reach the dashboard server");
  expect(fetchReport).toHaveBeenCalledTimes(1);

  offline = false;
  root.querySelector<HTMLButtonElement>("button.retry")?.click();
  await expect
    .poll(() => root.querySelector(".content")?.textContent)
    .toContain("91");
  expect(fetchReport).toHaveBeenCalledTimes(2);
  expect(fetchReport.mock.calls[1]?.[0]).toBe(
    "/api/runs/orchestration%3Areviewer%3Atask/report?format=json&cwd=%2Fprojects%2Frepo+with+spaces",
  );
});

it("loads a Markdown report when the connection returns and JSON is unavailable", async () => {
  const fetchReport = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(new Response("", { status: 404 }))
    .mockResolvedValueOnce(
      new Response("## Review findings\n\n- No findings."),
    );
  vi.stubGlobal("fetch", fetchReport);
  const report = document.createElement("review-report") as ReviewReport;
  report.runId = "orchestration:reviewer:task";
  const root = report.shadowRoot!;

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
