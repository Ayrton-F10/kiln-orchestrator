import { Effect } from "effect";
import type { Issue } from "./types.js";

/** Pluggable issue tracker adapter contract. */
export interface IssueTracker {
  /** Fetch issue metadata for a reference like "owner/repo#123" or a URL. */
  readonly fetchIssue: (ref: string) => Promise<Issue>;
}

interface CacheEntry {
  readonly issue: Issue;
  readonly expiresAt: number;
}

const TTL_MS = 5 * 60 * 1000;

/** In-memory TTL cache wrapping an underlying tracker. */
export const withCache = (tracker: IssueTracker): IssueTracker => {
  const cache = new Map<string, CacheEntry>();
  return {
    fetchIssue: async (ref) => {
      const now = Date.now();
      const cached = cache.get(ref);
      if (cached !== undefined && cached.expiresAt > now) {
        return cached.issue;
      }
      const issue = await tracker.fetchIssue(ref);
      cache.set(ref, { issue, expiresAt: now + TTL_MS });
      return issue;
    },
  };
};

/** Mock tracker returning fixture issues for any reference. */
export const createMockIssueTracker = (): IssueTracker => ({
  fetchIssue: async (ref) => {
    const match = ref.match(/#(\d+)/u);
    const number = match !== null ? Number(match[1]) : 1;
    return {
      number,
      title: `Mock issue ${String(number)}`,
      body: `Mock body for ${ref}`,
      url: `https://example.com/issues/${String(number)}`,
      state: "open",
    };
  },
});

/** Parse "owner/repo#123" or a GitHub URL into components. */
const parseRef = (ref: string): { owner: string; repo: string; number: number } | null => {
  const hashMatch = ref.match(/^([^/]+)\/([^#]+)#(\d+)$/u);
  if (hashMatch !== null) {
    return {
      owner: hashMatch[1],
      repo: hashMatch[2],
      number: Number(hashMatch[3]),
    };
  }
  const urlMatch = ref.match(
    /github\.com\/([^/]+)\/([^/]+)\/issues\/(\d+)/u,
  );
  if (urlMatch !== null) {
    return {
      owner: urlMatch[1],
      repo: urlMatch[2],
      number: Number(urlMatch[3]),
    };
  }
  return null;
};

/** GitHub tracker using fetch + optional token from env. */
export const createGitHubIssueTracker = (token?: string): IssueTracker => ({
  fetchIssue: async (ref) => {
    const parsed = parseRef(ref);
    if (parsed === null) {
      throw new Error(`Invalid issue reference: ${ref}`);
    }
    const { owner, repo, number } = parsed;
    const headers: Record<string, string> = {
      accept: "application/vnd.github+json",
      "user-agent": "sandcastle-dashboard",
    };
    if (token !== undefined && token.length > 0) {
      headers.authorization = `Bearer ${token}`;
    }
    const response = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/issues/${String(number)}`,
      { headers },
    );
    if (!response.ok) {
      throw new Error(`GitHub issue fetch failed: ${String(response.status)}`);
    }
    const data = (await response.json()) as {
      number: number;
      title: string;
      body?: string | null;
      html_url: string;
      state: string;
    };
    return {
      number: data.number,
      title: data.title,
      body: data.body ?? undefined,
      url: data.html_url,
      state: data.state === "closed" ? "closed" : "open",
    };
  },
});

/** Select a tracker based on environment. */
export const createIssueTracker = (): IssueTracker => {
  const kind = process.env.ISSUE_TRACKER ?? (process.env.GITHUB_TOKEN ? "github" : "mock");
  const base =
    kind === "github"
      ? createGitHubIssueTracker(process.env.GITHUB_TOKEN)
      : createMockIssueTracker();
  return withCache(base);
};

// Re-export Effect for potential future use.
export { Effect };
