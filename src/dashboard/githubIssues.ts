import { spawn } from "node:child_process";
import { Data, Effect } from "effect";
import {
  canonicalIssueRef,
  parseIssueRef,
} from "../kiln/adapters/issueReferences.js";

import { hasCode } from "./http.js";
import type { CreatedIssue, IssueDraft } from "./issue-tracker.js";

/** Why `gh issue create` could not publish an issue. */
export class GitHubIssueCreateError extends Data.TaggedError(
  "GitHubIssueCreateError",
)<{
  readonly message: string;
}> {}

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
