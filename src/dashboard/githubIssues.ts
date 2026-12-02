import { execFile } from "node:child_process";
import { Data, Effect, Schema } from "effect";
import { canonicalIssueRef } from "../issueRef.js";
import { hasCode } from "./http.js";
import type { ListedIssue } from "./types.js";

/** Why `gh issue list` could not produce a list. */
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

const ghIssuesSchema = Schema.parseJson(Schema.Array(ghIssueSchema));

const GH_ISSUE_LIST_ARGS = [
  "issue",
  "list",
  "--state",
  "open",
  "--limit",
  "100",
  "--json",
  "number,title,body,url,state,labels,updatedAt",
] as const;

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
    message: `\`gh issue list\` failed: ${failureDetail(error, stderr)}`,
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
            message: `Could not read \`gh issue list\` output: ${error.message}`,
          }),
      ),
    );
    return issues.map((issue) => toListedIssue(issue));
  });
