import { execFile } from "node:child_process";
import { Data, Effect, Schema } from "effect";
import { canonicalIssueRef } from "../kiln/adapters/issueReferences.js";

import { hasCode } from "./http.js";
import type { ListedIssue } from "./types.js";

/** Why `gh api` could not produce an issue list. */
export class GitHubIssueListError extends Data.TaggedError(
  "GitHubIssueListError",
)<{
  readonly message: string;
}> {}

const ghLabelSchema = Schema.Struct({ name: Schema.String });

const ghIssueSchema = Schema.Struct({
  number: Schema.Number,
  title: Schema.String,
  body: Schema.optional(Schema.NullOr(Schema.String)),
  url: Schema.String,
  state: Schema.String,
  labels: Schema.Array(ghLabelSchema),
  updatedAt: Schema.String,
});

type GhIssue = Schema.Schema.Type<typeof ghIssueSchema>;

const ghRestIssueSchema = Schema.Struct({
  number: Schema.Number,
  title: Schema.String,
  body: Schema.optional(Schema.NullOr(Schema.String)),
  html_url: Schema.String,
  state: Schema.String,
  labels: Schema.Array(ghLabelSchema),
  updated_at: Schema.String,
  pull_request: Schema.optional(Schema.Unknown),
});

type GhRestIssue = Schema.Schema.Type<typeof ghRestIssueSchema>;

const ghIssuePagesSchema = Schema.Array(Schema.Array(ghRestIssueSchema));

const ghIssuesSchema = Schema.parseJson(
  Schema.Union(ghIssuePagesSchema, Schema.Array(ghIssueSchema)),
);

const GH_ISSUE_LIST_ARGS = [
  "api",
  "--paginate",
  "--slurp",
  "repos/{owner}/{repo}/issues?state=open&per_page=100",
] as const;

const restIssueToGhIssue = (issue: GhRestIssue): GhIssue => ({
  number: issue.number,
  title: issue.title,
  ...(issue.body === undefined ? {} : { body: issue.body }),
  url: issue.html_url,
  state: issue.state,
  labels: issue.labels,
  updatedAt: issue.updated_at,
});

const isGhIssuePages = (
  issues: readonly (readonly GhRestIssue[])[] | readonly GhIssue[],
): issues is readonly (readonly GhRestIssue[])[] =>
  issues.some((page) => Array.isArray(page));

const flattenGhIssues = (
  issues: readonly (readonly GhRestIssue[])[] | readonly GhIssue[],
): readonly GhIssue[] =>
  isGhIssuePages(issues)
    ? issues
        .flat()
        .filter(
          (issue) =>
            issue.pull_request === undefined || issue.pull_request === null,
        )
        .map((issue) => restIssueToGhIssue(issue))
    : issues;

const toListedIssue = (issue: GhIssue): ListedIssue => ({
  ref: canonicalIssueRef(issue.url),
  title: issue.title,
  ...(issue.body === null || issue.body === undefined
    ? {}
    : { body: issue.body }),
  url: issue.url,
  state: issue.state.toLowerCase() === "closed" ? "closed" : "open",
  labels: issue.labels.map((label) => label.name),
  updatedAt: issue.updatedAt,
});

const stderrOf = (error: unknown): string =>
  error instanceof Error &&
  "stderr" in error &&
  typeof error.stderr === "string"
    ? error.stderr
    : "";

const failureDetail = (error: unknown, stderr: string): string => {
  if (stderr !== "") {
    return stderr.split(/\r?\n/u)[0] ?? "";
  }
  return error instanceof Error ? error.message : "unknown error";
};

const ghFailure = (error: unknown): GitHubIssueListError => {
  if (hasCode(error, "ENOENT")) {
    return new GitHubIssueListError({
      message:
        "GitHub issues need the GitHub CLI. Install `gh`, then run `gh auth login`.",
    });
  }
  const stderr = stderrOf(error).trim();
  if (/auth|login|token/iu.test(stderr)) {
    return new GitHubIssueListError({
      message:
        "The GitHub CLI is not authenticated. Run `gh auth login`, then refresh.",
    });
  }
  return new GitHubIssueListError({
    message: `\`gh api\` failed: ${failureDetail(error, stderr)}`,
  });
};

const runGhIssueList = (
  cwd: string,
): Effect.Effect<string, GitHubIssueListError> =>
  Effect.async<string, GitHubIssueListError>((resume) => {
    execFile(
      "gh",
      [...GH_ISSUE_LIST_ARGS],
      { cwd, encoding: "utf8" },
      (error, stdout) => {
        resume(
          error === null
            ? Effect.succeed(stdout)
            : Effect.fail(ghFailure(error)),
        );
      },
    );
  });

/** Read a repository's open issues through the host's authenticated `gh`. */
export const listGitHubIssues = (
  cwd: string,
): Effect.Effect<readonly ListedIssue[], GitHubIssueListError> =>
  Effect.gen(function* () {
    const output = yield* runGhIssueList(cwd);
    const issues = yield* Schema.decodeUnknown(ghIssuesSchema)(output).pipe(
      Effect.mapError(
        (error) =>
          new GitHubIssueListError({
            message: `Could not read \`gh api\` output: ${error.message}`,
          }),
      ),
    );
    return flattenGhIssues(issues).map((issue) => toListedIssue(issue));
  });
