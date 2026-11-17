import { describe, expect, it, vi } from "vitest";
import {
  createGitHubIssueTracker,
  createMockIssueTracker,
  withCache,
} from "./issue-tracker.js";

describe("issue tracker adapter", () => {
  it("mock adapter returns a fixture issue", async () => {
    const issue = await createMockIssueTracker().fetchIssue("owner/repo#42");
    expect(issue.number).toBe(42);
    expect(issue.url).toContain("42");
  });

  it("caches repeated fetches", async () => {
    const fetchIssue = vi.fn(async () => ({
      number: 1,
      title: "t",
      url: "u",
      state: "open" as const,
    }));
    const cached = withCache({ fetchIssue });
    await cached.fetchIssue("a");
    await cached.fetchIssue("a");
    expect(fetchIssue).toHaveBeenCalledTimes(1);
  });

  it("parses a GitHub reference and fetches it", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          number: 7,
          title: "Bug",
          html_url: "https://github.com/o/r/issues/7",
          state: "open",
        }),
        { status: 200 },
      ),
    );
    const issue = await createGitHubIssueTracker().fetchIssue("o/r#7");
    expect(issue.number).toBe(7);
    expect(issue.title).toBe("Bug");
    expect(fetchSpy).toHaveBeenCalledOnce();
    fetchSpy.mockRestore();
  });
});
