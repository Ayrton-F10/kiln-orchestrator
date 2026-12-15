import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  createGitHubIssueTracker,
  createIssueTracker,
  createMockIssueTracker,
  withCache,
} from "@f10-io/kiln-orchestrator";
import type { IssueTracker } from "@f10-io/kiln-orchestrator";

const tempRepo = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "issue-tracker-"));
  await mkdir(join(dir, ".sandcastle"), { recursive: true });
  return dir;
};

describe("issue tracker adapter", () => {
  it("mock adapter returns a fixture issue", async () => {
    const issue = await createMockIssueTracker().fetchIssue("owner/repo#42");
    expect(issue.number).toBe(42);
    expect(issue.url).toContain("42");
  });

  it("caches repeated fetches", async () => {
    const fetchIssue = vi.fn<IssueTracker["fetchIssue"]>(async () => ({
      number: 1,
      title: "t",
      url: "u",
      state: "open" as const,
    }));
    const cached = withCache({
      fetchIssue,
      listIssues: async () => [],
    });
    await cached.fetchIssue("a");
    await cached.fetchIssue("a");
    expect(fetchIssue).toHaveBeenCalledTimes(1);
  });

  it("parses a GitHub reference and fetches it", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json(
        {
          number: 7,
          title: "Bug",
          html_url: "https://github.com/o/r/issues/7",
          state: "open",
        },
        { status: 200 },
      ),
    );
    const issue = await createGitHubIssueTracker().fetchIssue("o/r#7");
    expect(issue.number).toBe(7);
    expect(issue.title).toBe("Bug");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    fetchSpy.mockRestore();
  });

  it("uses the configured github-issues tracker and its declared token", async () => {
    const dir = await tempRepo();
    try {
      await writeFile(
        join(dir, ".sandcastle", "config.json"),
        JSON.stringify({ issueTracker: "github-issues" }),
      );
      await writeFile(
        join(dir, ".sandcastle", ".env"),
        "GH_TOKEN=declared-token\n",
      );
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json(
          {
            number: 9,
            title: "Linked",
            html_url: "https://github.com/o/r/issues/9",
            state: "open",
          },
          { status: 200 },
        ),
      );
      const tracker = await createIssueTracker(dir);
      const issue = await tracker.fetchIssue("o/r#9");
      expect(issue.title).toBe("Linked");
      const init = fetchSpy.mock.calls[0]?.[1];
      expect(new Headers(init?.headers).get("authorization")).toBe(
        "Bearer declared-token",
      );
      fetchSpy.mockRestore();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("resolves no metadata for a tracker without a read adapter", async () => {
    const dir = await tempRepo();
    try {
      await writeFile(
        join(dir, ".sandcastle", "config.json"),
        JSON.stringify({ issueTracker: "linear" }),
      );
      const tracker = await createIssueTracker(dir);
      await expect(tracker.fetchIssue("ENG-123")).rejects.toThrow(
        "No issue tracker configured for metadata.",
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
