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
import { readScaffoldConfig } from "../kiln/adapters/projectSetup.js";
import type { ScaffoldConfig } from "../kiln/adapters/projectSetup.js";

import { resolveEnv } from "../kiln/adapters/hostEnvironment.js";
import { parseIssueRef } from "../kiln/adapters/issueReferences.js";
import type { ParsedIssueRef } from "../kiln/adapters/issueReferences.js";

import { listGitHubIssues } from "./github-issue-list.js";
import { createGitHubIssue } from "./githubIssues.js";
import type { Issue, ListedIssue } from "./types.js";

/** The tracker-neutral shape of a draft sub-issue to publish. */
export interface IssueDraft {
  /** The new issue's title. */
  readonly title: string;
  /** The new issue's body, already rendered for humans. */
  readonly body: string;
  /** The tracker reference of the parent, when the issue has one. */
  readonly parentRef?: string;
  /** Labels to apply, when the tracker supports them. */
  readonly labels?: readonly string[];
}

/** A tracker issue that was just created. */
export interface CreatedIssue {
  /** The canonical reference the work graph stores, such as "owner/repo#123". */
  readonly ref: string;
  /** The tracker's metadata for the new issue. */
  readonly issue: Issue;
}

/** Pluggable issue tracker adapter contract. */
export interface IssueTracker {
  /** Fetch issue metadata for a reference like "owner/repo#123" or a URL. */
  readonly fetchIssue: (ref: string) => Promise<Issue>;
  /** List the tracker's open issues, or reject with a message that says why. */
  readonly listIssues: () => Promise<readonly ListedIssue[]>;
  /**
   * Publish one draft. Every writable tracker plugs in here: GitHub uses `gh`,
   * Linear uses its API. A read-only tracker omits it, and publishing explains
   * why instead of failing silently.
   */
  readonly createIssue?: (draft: IssueDraft) => Promise<CreatedIssue>;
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
  const { createIssue } = tracker;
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
    ...(createIssue === undefined
      ? {}
      : { createIssue: (draft: IssueDraft) => createIssue(draft) }),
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
export const createMockIssueTracker = (): IssueTracker => {
  let lastCreated = 100;
  return {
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
    createIssue: (draft) => {
      lastCreated += 1;
      return Promise.resolve({
        ref: `owner/repo#${String(lastCreated)}`,
        issue: {
          number: lastCreated,
          title: draft.title,
          body: draft.body,
          url: `https://example.com/issues/${String(lastCreated)}`,
          state: "open",
        },
      });
    },
  };
};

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
  createIssue: (draft) =>
    runtime.runPromise(createGitHubIssue(options?.cwd ?? process.cwd(), draft)),
});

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

/** Everything an adapter factory may read from the project. */
export interface TrackerContext {
  readonly cwd: string;
  readonly config: ScaffoldConfig | undefined;
  readonly env: Record<string, string>;
}

/**
 * One entry per tracker Kiln can drive. Adding Linear is a new factory here
 * plus its adapter; the dashboard, publish route and work graph stay the same.
 */
export type TrackerFactory = (
  context: TrackerContext,
) => Effect.Effect<IssueTracker>;

const gitHubTracker: TrackerFactory = (context) =>
  Effect.gen(function* () {
    const hostGhToken = yield* Config.option(Config.string("GH_TOKEN")).pipe(
      Effect.orDie,
    );
    const hostGithubToken = yield* Config.option(
      Config.string("GITHUB_TOKEN"),
    ).pipe(Effect.orDie);
    const token = firstToken(
      context.env.GH_TOKEN,
      context.env.GITHUB_TOKEN,
      Option.getOrUndefined(hostGhToken),
      Option.getOrUndefined(hostGithubToken),
    );
    return withCache(createGitHubIssueTracker(token, { cwd: context.cwd }));
  });

const trackerFactories: Readonly<Record<string, TrackerFactory>> = {
  "github-issues": gitHubTracker,
};

const selectTracker = (repoDir: string) =>
  Effect.gen(function* () {
    const config = yield* readScaffoldConfig(repoDir).pipe(
      Effect.orElseSucceed(() => undefined),
    );
    const env = yield* resolveEnv(repoDir);
    const name = config?.issueTracker;
    const factory = name === undefined ? undefined : trackerFactories[name];
    if (factory === undefined) {
      // Linear, Beads and custom trackers have no adapter yet: the dashboard
      // shows their raw reference instead of fetched metadata.
      return noIssueTracker(name);
    }
    return yield* factory({ cwd: repoDir, config, env });
  });

/**
 * Select a tracker from the project's `.sandcastle/config.json` and the env
 * vars it declares. A project whose tracker has no read adapter resolves no
 * metadata, so the dashboard shows the raw issue reference instead.
 */
export const createIssueTracker = (repoDir: string): Promise<IssueTracker> =>
  runtime.runPromise(selectTracker(repoDir));

/** The tracker named in the project's config, or null when it has none. */
export const configuredTrackerName = (
  repoDir: string,
): Promise<string | null> =>
  runtime.runPromise(
    readScaffoldConfig(repoDir).pipe(
      Effect.orElseSucceed(() => undefined),
      Effect.map((config) => config?.issueTracker ?? null),
    ),
  );
