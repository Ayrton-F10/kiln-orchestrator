import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
} from "@effect/platform";
import { NodeFileSystem } from "@effect/platform-node";
import {
  Config,
  Data,
  DateTime,
  Effect,
  Layer,
  ManagedRuntime,
  Option,
  Schema,
} from "effect";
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

const runtime = ManagedRuntime.make(
  Layer.merge(NodeFileSystem.layer, FetchHttpClient.layer),
);

class IssueTrackerError extends Data.TaggedError("IssueTrackerError")<{
  readonly message: string;
}> {}

const now = (): number => DateTime.toDate(DateTime.unsafeNow()).getTime();

/** In-memory TTL cache wrapping an underlying tracker. */
export const withCache = (tracker: IssueTracker): IssueTracker => {
  const cache = new Map<string, CacheEntry>();
  return {
    fetchIssue: (ref) => {
      const current = now();
      const cached = cache.get(ref);
      if (cached !== undefined && cached.expiresAt > current) {
        return Promise.resolve(cached.issue);
      }
      return tracker.fetchIssue(ref).then((issue) => {
        cache.set(ref, { issue, expiresAt: current + TTL_MS });
        return issue;
      });
    },
  };
};

/** Mock tracker returning fixture issues for any reference. */
export const createMockIssueTracker = (): IssueTracker => ({
  fetchIssue: (ref) => {
    const match = /#(?<number>\d+)/u.exec(ref);
    const number =
      match?.groups?.number === undefined ? 1 : Number(match.groups.number);
    return Promise.resolve<Issue>({
      number,
      title: `Mock issue ${String(number)}`,
      body: `Mock body for ${ref}`,
      url: `https://example.com/issues/${String(number)}`,
      state: "open",
    });
  },
});

interface IssueRef {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
}

/** Parse "owner/repo#123" or a GitHub URL into components. */
const parseRef = (ref: string): IssueRef | null => {
  const hashMatch = /^(?<owner>[^/]+)\/(?<repo>[^#]+)#(?<number>\d+)$/u.exec(
    ref,
  );
  if (hashMatch?.groups !== undefined) {
    return {
      owner: hashMatch.groups.owner ?? "",
      repo: hashMatch.groups.repo ?? "",
      number: Number(hashMatch.groups.number ?? 0),
    };
  }
  const urlMatch =
    /github\.com\/(?<owner>[^/]+)\/(?<repo>[^/]+)\/issues\/(?<number>\d+)/u.exec(
      ref,
    );
  if (urlMatch?.groups !== undefined) {
    return {
      owner: urlMatch.groups.owner ?? "",
      repo: urlMatch.groups.repo ?? "",
      number: Number(urlMatch.groups.number ?? 0),
    };
  }
  return null;
};

const gitHubIssueSchema = Schema.Struct({
  number: Schema.Number,
  title: Schema.String,
  body: Schema.optional(Schema.NullOr(Schema.String)),
  html_url: Schema.String,
  state: Schema.String,
});

const fetchGitHubIssue = (parsed: IssueRef, headers: Record<string, string>) =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const request = HttpClientRequest.get(
      `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/issues/${String(parsed.number)}`,
    ).pipe(HttpClientRequest.setHeaders(headers));
    const response = yield* client.execute(request);
    if (response.status < 200 || response.status >= 300) {
      return yield* new IssueTrackerError({
        message: `GitHub issue fetch failed: ${String(response.status)}`,
      });
    }
    const data = yield* response.json.pipe(
      Effect.flatMap(Schema.decodeUnknown(gitHubIssueSchema)),
    );
    const issue: Issue = {
      number: data.number,
      title: data.title,
      body: data.body ?? undefined,
      url: data.html_url,
      state: data.state === "closed" ? "closed" : "open",
    };
    return issue;
  });

/** GitHub tracker using fetch + optional token from env. */
export const createGitHubIssueTracker = (token?: string): IssueTracker => ({
  fetchIssue: (ref) => {
    const parsed = parseRef(ref);
    if (parsed === null) {
      return Promise.reject(new Error(`Invalid issue reference: ${ref}`));
    }
    const headers: Record<string, string> = {
      accept: "application/vnd.github+json",
      "user-agent": "sandcastle-dashboard",
    };
    if (token !== undefined && token.length > 0) {
      headers.authorization = `Bearer ${token}`;
    }
    return runtime.runPromise(fetchGitHubIssue(parsed, headers));
  },
});

/** The configured tracker, mapped to the runtime adapter that can read it. */
const trackerKind = (name: string | undefined): "github" | "none" =>
  // Linear, Beads and custom trackers have no read adapter yet: the dashboard
  // shows their raw reference instead of fetched metadata.
  name === "github-issues" ? "github" : "none";

const firstToken = (
  ...values: readonly (string | undefined)[]
): string | undefined =>
  values.find((value) => value !== undefined && value !== "");

const noIssueTracker = (): IssueTracker => ({
  fetchIssue: () =>
    Promise.reject(new Error("No issue tracker configured for metadata.")),
});

const selectTracker = (repoDir: string) =>
  Effect.gen(function* () {
    const config = yield* readScaffoldConfig(repoDir).pipe(
      Effect.orElseSucceed(() => undefined),
    );
    const env = yield* resolveEnv(repoDir);
    if (trackerKind(config?.issueTracker) !== "github") {
      return noIssueTracker();
    }
    const hostGhToken = yield* Config.option(Config.string("GH_TOKEN"));
    const hostGithubToken = yield* Config.option(Config.string("GITHUB_TOKEN"));
    const token = firstToken(
      env.GH_TOKEN,
      env.GITHUB_TOKEN,
      Option.getOrUndefined(hostGhToken),
      Option.getOrUndefined(hostGithubToken),
    );
    return withCache(createGitHubIssueTracker(token));
  });

/**
 * Select a tracker from the project's `.sandcastle/config.json` and the env
 * vars it declares. A project whose tracker has no read adapter resolves no
 * metadata, so the dashboard shows the raw issue reference instead.
 */
export const createIssueTracker = (repoDir: string): Promise<IssueTracker> =>
  runtime.runPromise(selectTracker(repoDir));
