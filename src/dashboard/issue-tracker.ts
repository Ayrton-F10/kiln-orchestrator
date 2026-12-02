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
import { parseIssueRef } from "../issueRef.js";
import type { ParsedIssueRef } from "../issueRef.js";
import { listGitHubIssues } from "./githubIssues.js";
import type { Issue, ListedIssue } from "./types.js";

/** Pluggable issue tracker adapter contract. */
export interface IssueTracker {
  /** Fetch issue metadata for a reference like "owner/repo#123" or a URL. */
  readonly fetchIssue: (ref: string) => Promise<Issue>;
  /** List the tracker's open issues, or reject with a message that says why. */
  readonly listIssues: () => Promise<readonly ListedIssue[]>;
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

/** In-memory TTL cache wrapping an underlying tracker's single-issue fetches. */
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
    // A list is what Refresh refetches, so caching it would make Refresh lie.
    listIssues: () => tracker.listIssues(),
  };
};

const mockListedIssue = (number: number): ListedIssue => ({
  ref: `owner/repo#${String(number)}`,
  title: `Mock issue ${String(number)}`,
  body: `Mock body for issue ${String(number)}`,
  url: `https://example.com/issues/${String(number)}`,
  state: "open",
  labels: number === 1 ? ["mock", "ready"] : ["mock"],
  updatedAt: "2026-12-01T00:00:00.000Z",
});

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
  listIssues: () => Promise.resolve([mockListedIssue(1), mockListedIssue(2)]),
});

const gitHubIssueSchema = Schema.Struct({
  number: Schema.Number,
  title: Schema.String,
  body: Schema.optional(Schema.NullOr(Schema.String)),
  html_url: Schema.String,
  state: Schema.String,
});

const fetchGitHubIssue = (
  parsed: ParsedIssueRef,
  headers: Record<string, string>,
) =>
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

/** GitHub tracker using fetch for one issue and the host `gh` CLI for lists. */
export const createGitHubIssueTracker = (
  token?: string,
  options?: { readonly cwd?: string },
): IssueTracker => ({
  fetchIssue: (ref) => {
    const parsed = parseIssueRef(ref);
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
  listIssues: () =>
    runtime.runPromise(
      listGitHubIssues(options?.cwd ?? process.cwd()).pipe(
        Effect.mapError(
          (error) => new IssueTrackerError({ message: error.message }),
        ),
      ),
    ),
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

const listUnavailable = (name: string | undefined): string =>
  name === undefined
    ? "This project has no issue tracker. Set `issueTracker` in `.sandcastle/config.json`."
    : `The ${name} issue tracker has no list adapter yet. Kiln can list GitHub Issues.`;

const noIssueTracker = (name: string | undefined): IssueTracker => ({
  fetchIssue: () =>
    Promise.reject(new Error("No issue tracker configured for metadata.")),
  listIssues: () => Promise.reject(new Error(listUnavailable(name))),
});

const selectTracker = (repoDir: string) =>
  Effect.gen(function* () {
    const config = yield* readScaffoldConfig(repoDir).pipe(
      Effect.orElseSucceed(() => undefined),
    );
    const env = yield* resolveEnv(repoDir);
    if (trackerKind(config?.issueTracker) !== "github") {
      return noIssueTracker(config?.issueTracker);
    }
    const hostGhToken = yield* Config.option(Config.string("GH_TOKEN"));
    const hostGithubToken = yield* Config.option(Config.string("GITHUB_TOKEN"));
    const token = firstToken(
      env.GH_TOKEN,
      env.GITHUB_TOKEN,
      Option.getOrUndefined(hostGhToken),
      Option.getOrUndefined(hostGithubToken),
    );
    return withCache(createGitHubIssueTracker(token, { cwd: repoDir }));
  });

/**
 * Select a tracker from the project's `.sandcastle/config.json` and the env
 * vars it declares. A project whose tracker has no read adapter resolves no
 * metadata, so the dashboard shows the raw issue reference instead.
 */
export const createIssueTracker = (repoDir: string): Promise<IssueTracker> =>
  runtime.runPromise(selectTracker(repoDir));

/** What `GET /api/issues` reports for one workspace. */
export interface ProjectIssues {
  /** The configured tracker name, or null when the project has none. */
  readonly tracker: string | null;
  /** The tracker's open issues, empty when it cannot list them. */
  readonly issues: readonly ListedIssue[];
  /** Why the list is empty, when it could not be read. */
  readonly error?: string;
}

const trackerName = (repoDir: string): Promise<string | null> =>
  runtime.runPromise(
    readScaffoldConfig(repoDir).pipe(
      Effect.orElseSucceed(() => undefined),
      Effect.map((config) => config?.issueTracker ?? null),
    ),
  );

const listErrorMessage = (error: unknown): string =>
  error instanceof Error
    ? error.message
    : "Could not list the project's issues.";

/**
 * List a workspace's issues, explaining rather than throwing when it cannot.
 * The route always answers 200 so the dashboard can show the explanation.
 */
const listWithTracker = (
  repoDir: string,
  tracker: string | null,
): Promise<ProjectIssues> =>
  createIssueTracker(repoDir)
    .then((adapter) => adapter.listIssues())
    .then((issues) => ({ tracker, issues }))
    .catch((error: unknown) => ({
      tracker,
      issues: [],
      error: listErrorMessage(error),
    }));

export const listProjectIssues = (repoDir: string): Promise<ProjectIssues> =>
  trackerName(repoDir).then((tracker) => listWithTracker(repoDir, tracker));
