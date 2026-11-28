import { Effect } from "effect";
import { NodeFileSystem } from "@effect/platform-node";
import { readScaffoldConfig } from "../InitService.js";
import { resolveEnv } from "../EnvResolver.js";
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
const parseRef = (
  ref: string,
): { owner: string; repo: string; number: number } | null => {
  const hashMatch = ref.match(/^([^/]+)\/([^#]+)#(\d+)$/u);
  if (hashMatch !== null) {
    return {
      owner: hashMatch[1] ?? "",
      repo: hashMatch[2] ?? "",
      number: Number(hashMatch[3] ?? 0),
    };
  }
  const urlMatch = ref.match(/github\.com\/([^/]+)\/([^/]+)\/issues\/(\d+)/u);
  if (urlMatch !== null) {
    return {
      owner: urlMatch[1] ?? "",
      repo: urlMatch[2] ?? "",
      number: Number(urlMatch[3] ?? 0),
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

/** The configured tracker, mapped to the runtime adapter that can read it. */
const trackerKind = (name: string | undefined): "github" | "none" =>
  // Linear, Beads and custom trackers have no read adapter yet: the dashboard
  // shows their raw reference instead of fetched metadata.
  name === "github-issues" ? "github" : "none";

const readConfig = (repoDir: string) =>
  Effect.runPromise(
    readScaffoldConfig(repoDir).pipe(
      Effect.provide(NodeFileSystem.layer),
      Effect.orElseSucceed(() => undefined),
    ),
  );

const readEnv = (repoDir: string) =>
  Effect.runPromise(
    resolveEnv(repoDir).pipe(Effect.provide(NodeFileSystem.layer)),
  );

const firstToken = (
  ...values: readonly (string | undefined)[]
): string | undefined =>
  values.find((value) => value !== undefined && value !== "");

/**
 * Select a tracker from the project's `.sandcastle/config.json` and the env
 * vars it declares. A project whose tracker has no read adapter resolves no
 * metadata, so the dashboard shows the raw issue reference instead.
 */
export const createIssueTracker = async (
  repoDir: string,
): Promise<IssueTracker> => {
  const [config, env] = await Promise.all([
    readConfig(repoDir),
    readEnv(repoDir),
  ]);
  if (trackerKind(config?.issueTracker) !== "github") {
    return {
      fetchIssue: async () => {
        throw new Error("No issue tracker configured for metadata.");
      },
    };
  }
  const token = firstToken(
    env.GH_TOKEN,
    env.GITHUB_TOKEN,
    process.env.GH_TOKEN,
    process.env.GITHUB_TOKEN,
  );
  return withCache(createGitHubIssueTracker(token));
};
