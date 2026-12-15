import { execFile, spawn } from "node:child_process";
import { Data, Effect, Schema } from "effect";
import { canonicalIssueRef, parseIssueRef } from "../kiln/sandcastle.js";
import { hasCode } from "./http.js";
import type { CreatedIssue, IssueDraft } from "./issue-tracker.js";
import type { ListedIssue } from "./types.js";

/** Why `gh api` could not produce an issue list. */
export class GitHubIssueListError extends Data.TaggedError(
  "GitHubIssueListError",
)<{
  readonly message: string;
}> {}

/** Why `gh issue create` could not publish an issue. */
export class GitHubIssueCreateError extends Data.TaggedError(
  "GitHubIssueCreateError",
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
): issues is readonly (readonly GhRestIssue[])[] => issues.some(Array.isArray);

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
        .map(restIssueToGhIssue)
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

const createTimeoutMs = 60_000;

const ignoreStdinError = (): undefined => undefined;

interface GhCreateResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number | null;
}

const runGhIssueCreate = (
  cwd: string,
  args: readonly string[],
  input: string,
): Effect.Effect<GhCreateResult, GitHubIssueCreateError> =>
  Effect.async((resume) => {
    const child = spawn("gh", [...args], {
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
      timeout: createTimeoutMs,
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      resume(Effect.fail(ghCreateFailure(error)));
    });
    child.on("close", (code) => {
      resume(Effect.succeed({ stdout, stderr, code }));
    });
    // `gh` may exit without reading its stdin (a rejected `--parent`, say); the
    // EPIPE that follows is harmless, but unhandled it would crash the process.
    child.stdin?.on("error", ignoreStdinError);
    child.stdin?.end(input);
    return Effect.sync(() => {
      child.kill();
    });
  });

const issueUrl = (ref: string): string | undefined => {
  const parsed = parseIssueRef(ref);
  return parsed === null
    ? undefined
    : `https://github.com/${parsed.owner}/${parsed.repo}/issues/${String(parsed.number)}`;
};

const isUnknownParentFlag = (stderr: string): boolean =>
  /unknown flag:? --parent|unknown shorthand flag/iu.test(stderr);

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const ghCreateFailure = (error: unknown): GitHubIssueCreateError => {
  if (hasCode(error, "ENOENT")) {
    return new GitHubIssueCreateError({
      message:
        "Publishing needs the GitHub CLI. Install `gh`, then run `gh auth login`.",
    });
  }
  return new GitHubIssueCreateError({
    message: `Could not run \`gh issue create\`: ${messageOf(error)}`,
  });
};

const createFailure = (result: GhCreateResult): GitHubIssueCreateError => {
  const stderr = result.stderr.trim();
  if (/auth|login|token/iu.test(stderr)) {
    return new GitHubIssueCreateError({
      message:
        "The GitHub CLI is not authenticated. Run `gh auth login`, then try again.",
    });
  }
  const detail = stderr.split(/\r?\n/u)[0] ?? "";
  return new GitHubIssueCreateError({
    message:
      detail === ""
        ? `\`gh issue create\` exited with code ${String(result.code ?? "unknown")}.`
        : `\`gh issue create\` failed: ${detail}`,
  });
};

const issueNumberFromUrl = (url: string): number => {
  const match = /\/issues\/(?<number>\d+)(?:[/?#]|$)/u.exec(url);
  return match?.groups?.number === undefined ? 0 : Number(match.groups.number);
};

const createArgs = (draft: IssueDraft): string[] => {
  const args = ["issue", "create", "--title", draft.title, "--body-file", "-"];
  for (const label of draft.labels ?? []) {
    args.push("--label", label);
  }
  return args;
};

const createWithParent = (
  cwd: string,
  draft: IssueDraft,
  args: readonly string[],
): Effect.Effect<GhCreateResult, GitHubIssueCreateError> =>
  Effect.gen(function* () {
    const parent =
      draft.parentRef === undefined ? undefined : issueUrl(draft.parentRef);
    if (draft.parentRef !== undefined && parent === undefined) {
      return yield* new GitHubIssueCreateError({
        message: `Cannot publish under ${draft.parentRef}: it is not a GitHub issue reference.`,
      });
    }
    const result = yield* runGhIssueCreate(
      cwd,
      parent === undefined ? args : [...args, "--parent", parent],
      draft.body,
    );
    if (result.code === 0) {
      return result;
    }
    if (parent !== undefined && isUnknownParentFlag(result.stderr)) {
      return yield* runGhIssueCreate(
        cwd,
        args,
        `${draft.body}\n\nParent: ${parent}\n`,
      );
    }
    return yield* createFailure(result);
  });

const createdFrom = (
  draft: IssueDraft,
  result: { readonly stdout: string },
): CreatedIssue => {
  const url = result.stdout
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => /^https?:\/\/\S+\/issues\/\d+$/u.test(line));
  if (url === undefined) {
    throw new GitHubIssueCreateError({
      message: `\`gh issue create\` did not print the new issue's URL: ${result.stdout.trim()}`,
    });
  }
  return {
    ref: canonicalIssueRef(url),
    issue: {
      number: issueNumberFromUrl(url),
      title: draft.title,
      body: draft.body,
      url,
      state: "open",
    },
  };
};

/**
 * Create one GitHub issue through the host's authenticated `gh`. The body goes
 * over stdin, so a long brief never hits the argument limit. Native sub-issues
 * are used when `gh` supports `--parent`; older CLIs get a `Parent:` line in
 * the body instead.
 */
export const createGitHubIssue = (
  cwd: string,
  draft: IssueDraft,
): Effect.Effect<CreatedIssue, GitHubIssueCreateError> =>
  Effect.gen(function* () {
    const result = yield* createWithParent(cwd, draft, createArgs(draft));
    return createdFrom(draft, result);
  });
