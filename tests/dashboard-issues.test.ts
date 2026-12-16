import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  canonicalIssueRef,
  createIssueTracker,
  createMockIssueTracker,
  startDashboard,
} from "@f10-io/kiln-orchestrator";

// The dashboard lists GitHub Issues through the host `gh` CLI. These tests put
// a fake `gh` first on PATH, so no network or real authentication is involved.
// The fake is a POSIX shell script, hence the Windows skips.

const isWindows = process.platform === "win32";

const issuesResponse = z.object({
  tracker: z.string().nullable(),
  issues: z.array(z.unknown()),
  error: z.string().optional(),
});

const restIssuePage = (
  page: number,
  count: number,
): {
  number: number;
  title: string;
  body: null;
  html_url: string;
  state: string;
  labels: never[];
  updated_at: string;
}[] =>
  Array.from({ length: count }, (_, index) => {
    const number = page * 100 + index + 1;
    return {
      number,
      title: `Issue ${String(number)}`,
      body: null,
      html_url: `https://github.com/o/r/issues/${String(number)}`,
      state: "open",
      labels: [],
      updated_at: "2026-12-01T00:00:00Z",
    };
  });

const tempRepo = (config?: unknown): string => {
  const dir = mkdtempSync(join(tmpdir(), "dashboard-issues-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "--allow-empty", "-m", "init"], {
    cwd: dir,
    stdio: "ignore",
  });
  if (config !== undefined) {
    mkdirSync(join(dir, ".sandcastle"));
    writeFileSync(
      join(dir, ".sandcastle", "config.json"),
      JSON.stringify(config),
    );
  }
  return dir;
};

const fakeGh = (script: string): string => {
  const bin = mkdtempSync(join(tmpdir(), "fake-gh-"));
  writeFileSync(join(bin, "gh"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return bin;
};

const useFakeGh = (bin: string): void => {
  vi.stubEnv("PATH", [bin, process.env.PATH ?? ""].join(delimiter));
};

const issueJson = JSON.stringify([
  {
    number: 7,
    title: "Bug",
    body: "The body",
    url: "https://github.com/o/r/issues/7",
    state: "OPEN",
    labels: [{ name: "bug" }, { name: "ready" }],
    updatedAt: "2026-12-01T00:00:00Z",
  },
]);

const listingGh = (): string => fakeGh(`printf '%s\\n' '${issueJson}'`);

const authFailureGh = (): string =>
  fakeGh(
    "echo 'To get started with GitHub CLI, please run: gh auth login' >&2\nexit 1",
  );

describe("issue listing", () => {
  let dirs: string[] = [];

  beforeEach(() => {
    dirs = [];
  });

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
    vi.unstubAllEnvs();
  });

  it("returns mock fixtures from the mock tracker", async () => {
    const issues = await createMockIssueTracker().listIssues();
    expect(issues.length).toBeGreaterThan(0);
    expect(issues[0]?.ref).toMatch(/#\d+$/u);
  });

  it("derives the canonical ref from a GitHub URL and keeps other refs", () => {
    expect(canonicalIssueRef("https://github.com/o/r/issues/7")).toBe("o/r#7");
    expect(canonicalIssueRef(" o/r#7 ")).toBe("o/r#7");
    expect(canonicalIssueRef("ENG-123")).toBe("ENG-123");
  });

  it.skipIf(isWindows)(
    "lists open issues through gh and derives canonical refs",
    async () => {
      const dir = tempRepo({ issueTracker: "github-issues" });
      dirs.push(dir);
      useFakeGh(listingGh());
      const tracker = await createIssueTracker(dir);
      await expect(tracker.listIssues()).resolves.toStrictEqual([
        {
          ref: "o/r#7",
          title: "Bug",
          body: "The body",
          url: "https://github.com/o/r/issues/7",
          state: "open",
          labels: ["bug", "ready"],
          updatedAt: "2026-12-01T00:00:00Z",
        },
      ]);
    },
  );

  it.skipIf(isWindows)(
    "pages through all open issues instead of stopping at 100",
    async () => {
      const dir = tempRepo({ issueTracker: "github-issues" });
      dirs.push(dir);
      const argsPath = join(dir, "gh-args.txt");
      const pullRequest = {
        number: 999,
        title: "A pull request",
        body: null,
        html_url: "https://github.com/o/r/pull/999",
        state: "open",
        labels: [],
        updated_at: "2026-12-01T00:00:00Z",
        pull_request: { url: "https://api.github.com/repos/o/r/pulls/999" },
      };
      const response = [
        [...restIssuePage(0, 100), pullRequest],
        restIssuePage(1, 50),
      ];
      const bin = fakeGh(
        `printf '%s\\n' "$@" > ${JSON.stringify(argsPath)}\nprintf '%s\\n' '${JSON.stringify(response)}'`,
      );
      dirs.push(bin);
      useFakeGh(bin);
      const tracker = await createIssueTracker(dir);
      const listed = await tracker.listIssues();
      expect(listed).toHaveLength(150);
      expect(listed.at(-1)?.ref).toBe("o/r#150");
      expect(listed.some((issue) => issue.ref === "o/r#999")).toBe(false);
      const args = readFileSync(argsPath, "utf8").trim().split("\n");
      expect(args[0]).toBe("api");
      expect(args).toContain("--paginate");
      expect(args).toContain("--slurp");
      expect(args).toContain(
        "repos/{owner}/{repo}/issues?state=open&per_page=100",
      );
    },
  );

  it.skipIf(isWindows)(
    "explains how to authenticate gh when it fails",
    async () => {
      const dir = tempRepo({ issueTracker: "github-issues" });
      dirs.push(dir);
      useFakeGh(authFailureGh());
      const tracker = await createIssueTracker(dir);
      await expect(tracker.listIssues()).rejects.toThrow(/gh auth login/u);
    },
  );

  it.skipIf(isWindows)("explains how to install a missing gh", async () => {
    const dir = tempRepo({ issueTracker: "github-issues" });
    const empty = mkdtempSync(join(tmpdir(), "empty-path-"));
    dirs.push(dir, empty);
    vi.stubEnv("PATH", empty);
    const tracker = await createIssueTracker(dir);
    await expect(tracker.listIssues()).rejects.toThrow(/Install `gh`/u);
  });

  it("reports the trackers without a list adapter", async () => {
    const dir = tempRepo({ issueTracker: "linear" });
    dirs.push(dir);
    const tracker = await createIssueTracker(dir);
    await expect(tracker.listIssues()).rejects.toThrow(/GitHub Issues/u);
  });

  it.skipIf(isWindows)(
    "serves the list from /api/issues without failing the request",
    async () => {
      const dir = tempRepo({ issueTracker: "github-issues" });
      dirs.push(dir);
      useFakeGh(listingGh());
      const dashboard = await startDashboard({ cwd: dir });
      try {
        const url = new URL("/api/issues", dashboard.url);
        url.searchParams.set("cwd", dir);
        const response = await fetch(url);
        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toMatchObject({
          tracker: "github-issues",
          issues: [{ ref: "o/r#7", title: "Bug", labels: ["bug", "ready"] }],
        });
      } finally {
        await dashboard.close();
      }
    },
  );

  it("serves an explanatory empty state for an unsupported tracker", async () => {
    const dir = tempRepo({ issueTracker: "linear" });
    dirs.push(dir);
    const dashboard = await startDashboard({ cwd: dir });
    try {
      const url = new URL("/api/issues", dashboard.url);
      url.searchParams.set("cwd", dir);
      const response = await fetch(url);
      expect(response.status).toBe(200);
      const payload = issuesResponse.parse(await response.json());
      expect(payload.tracker).toBe("linear");
      expect(payload.issues).toStrictEqual([]);
      expect(payload.error).toContain("GitHub Issues");
    } finally {
      await dashboard.close();
    }
  });

  it.skipIf(isWindows)(
    "serves the gh failure explanation with status 200",
    async () => {
      const dir = tempRepo({ issueTracker: "github-issues" });
      dirs.push(dir);
      useFakeGh(authFailureGh());
      const dashboard = await startDashboard({ cwd: dir });
      try {
        const url = new URL("/api/issues", dashboard.url);
        url.searchParams.set("cwd", dir);
        const response = await fetch(url);
        expect(response.status).toBe(200);
        const payload = issuesResponse.parse(await response.json());
        expect(payload.tracker).toBe("github-issues");
        expect(payload.issues).toStrictEqual([]);
        expect(payload.error).toContain("gh auth login");
      } finally {
        await dashboard.close();
      }
    },
  );
});
