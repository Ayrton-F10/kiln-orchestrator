/* oxlint-disable eslint/curly, eslint/max-lines, eslint/max-lines-per-function, eslint/max-params, eslint/no-nested-ternary, promise/avoid-new, promise/param-names, typescript/no-unsafe-type-assertion */
/**
 * Host-side PR-Agent review engine.
 *
 * PR-Agent runs on the host with the task worktree as its cwd, in plain-diff
 * mode: no hosted PR, no platform token and no clean working tree required.
 * The diff and both reports are written under `.sandcastle/reviews/`, and the
 * review verdict is decided by the pure {@link reviewPolicy}.
 *
 * Repository `.pr_agent.toml` files are never loaded: plain-diff mode reads no
 * repository settings, and configuration comes only from a host-owned file
 * passed with `--extra_config_url`. Otherwise the implementing agent could
 * write a config file that disables its own review.
 */

import { execFile } from "node:child_process";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { Effect } from "effect";
import type { FileSystem } from "@effect/platform";
import { NodeFileSystem } from "@effect/platform-node";
import { hostGit } from "../hostGit.js";
import { jjCommandRunnerService } from "../JjWorkspaceManager.js";
import { describeError, OrchestrateError } from "./config.js";
import { reviewCheckFailure } from "./review-check.js";
import { resolveEnv } from "../EnvResolver.js";

/** The binary used for reviews and the preflight. Override with `PR_AGENT_BIN`. */
export const prAgentBinary = (): string => {
  const configured = process.env.PR_AGENT_BIN?.trim();
  return configured !== undefined && configured.length > 0
    ? configured
    : "pr-agent";
};

/** One finding from PR-Agent's `key_issues_to_review` list. */
export interface PrAgentFinding {
  readonly relevant_file?: string;
  readonly file?: string;
  readonly issue_header?: string;
  readonly header?: string;
  readonly issue_content?: string;
  readonly detail?: string;
  readonly start_line?: number | string;
  readonly end_line?: number | string;
  readonly line?: number | string;
}

/** Coverage information attached by PR-Agent when parts of a diff were skipped. */
export interface PrAgentCoverage {
  readonly files_not_reviewed?: readonly string[];
  readonly files_partially_reviewed?: readonly string[];
  readonly failed_chunks?: number | string;
}

/**
 * The structured PR-Agent report. Both the raw snake_case JSON and the
 * `{"review": {...}}` wrapper are accepted; `reviewPolicy` normalises either.
 */
export interface PrAgentReport {
  readonly review_skipped?: string;
  readonly review?: PrAgentReport;
  readonly key_issues_to_review?: readonly PrAgentFinding[];
  readonly keyIssues?: readonly PrAgentFinding[];
  readonly security_concerns?: unknown;
  readonly securityConcerns?: unknown;
  readonly score?: number | string;
  readonly risk_level?: string;
  readonly riskLevel?: string;
  readonly relevant_tests?: unknown;
  readonly tests?: unknown;
  readonly review_priority_files?: readonly string[];
  readonly coverage?: PrAgentCoverage;
  readonly files_not_reviewed?: readonly string[];
  readonly failed_chunks?: number | string;
}

/** Knobs for the review verdict. All defaults block on real problems. */
export interface ReviewPolicyConfig {
  /** Block when `key_issues_to_review` is non-empty. Default: true. */
  readonly blockOnKeyIssues?: boolean;
  /** Block when `security_concerns` is anything other than "no". Default: true. */
  readonly blockOnSecurityConcerns?: boolean;
  /** Also block when coverage is partial. Default: false. */
  readonly blockOnPartial?: boolean;
  /** Optional minimum score required to approve. */
  readonly minScore?: number;
}

/** The verdict consumed by the fix pass and the final task result. */
export interface ReviewPolicy {
  readonly approved: boolean;
  /** Findings formatted as actionable lines for the fixer prompt. */
  readonly findings: readonly string[];
  readonly partial: boolean;
  readonly score: number | undefined;
  readonly risk: string | undefined;
  readonly tests: string | undefined;
}

interface NormalizedCoverage {
  readonly files_not_reviewed: readonly string[];
  readonly files_partially_reviewed: readonly string[];
  readonly failed_chunks: number;
}

interface NormalizedReport {
  readonly findings: readonly PrAgentFinding[];
  readonly security: unknown;
  readonly score: number | undefined;
  readonly risk: string | undefined;
  readonly tests: string | undefined;
  readonly coverage: NormalizedCoverage;
}

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};

const asText = (value: unknown): string =>
  typeof value === "string"
    ? value.trim()
    : typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : "";

const asNumber = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
};

const asLines = (value: unknown): readonly string[] =>
  Array.isArray(value)
    ? value.map((item) => asText(item)).filter((item) => item.length > 0)
    : asText(value).length > 0
      ? [asText(value)]
      : [];

const normalizeReport = (input: PrAgentReport): NormalizedReport => {
  // PR-Agent's JSON output nests the review under `review`; accept both shapes.
  const record = asRecord(input);
  const nested = asRecord(record.review);
  const report = Object.keys(nested).length > 0 ? nested : record;
  // `coverage` sits beside `review` in PR-Agent's output, not inside it.
  const coverage = asRecord(report.coverage ?? record.coverage);
  const findingsValue = report.key_issues_to_review ?? report.keyIssues ?? [];
  return {
    findings: Array.isArray(findingsValue)
      ? findingsValue.map((finding) => asRecord(finding))
      : [],
    security: report.security_concerns ?? report.securityConcerns,
    score: asNumber(report.score),
    risk: asText(report.risk_level ?? report.riskLevel) || undefined,
    tests: asText(report.relevant_tests ?? report.tests) || undefined,
    coverage: {
      files_not_reviewed: asLines(
        coverage.files_not_reviewed ?? report.files_not_reviewed,
      ),
      files_partially_reviewed: asLines(
        coverage.files_partially_reviewed ?? report.files_partially_reviewed,
      ),
      failed_chunks:
        asNumber(coverage.failed_chunks ?? report.failed_chunks) ?? 0,
    },
  };
};

/** PR-Agent writes "No" when there are no security concerns. */
export const hasSecurityConcerns = (value: unknown): boolean => {
  if (value === undefined || value === null || value === false) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    return text !== "" && text !== "no";
  }
  return true;
};

const formatFinding = (finding: PrAgentFinding): string => {
  const file =
    asText(finding.relevant_file) || asText(finding.file) || "unknown file";
  const start = asText(finding.start_line) || asText(finding.line);
  const end = asText(finding.end_line) || start;
  const location =
    start.length > 0 && end.length > 0
      ? end === start || end.length === 0
        ? `:${start}`
        : `:${start}-${end}`
      : "";
  const header =
    asText(finding.issue_header) || asText(finding.header) || "Finding";
  const detail = asText(finding.issue_content) || asText(finding.detail);
  return `- ${file}${location} — ${header}${detail.length > 0 ? `: ${detail}` : ""}`;
};

/**
 * Pure verdict function. By design, any structured finding or security concern
 * blocks approval; partial coverage is reported but does not block unless the
 * caller opts in.
 */
export const reviewPolicy = (
  report: PrAgentReport,
  config: ReviewPolicyConfig = {},
): ReviewPolicy => {
  const normalized = normalizeReport(report);
  const findings = normalized.findings.map(formatFinding);
  const badSecurity = hasSecurityConcerns(normalized.security);
  const partial =
    normalized.coverage.files_not_reviewed.length > 0 ||
    normalized.coverage.files_partially_reviewed.length > 0 ||
    normalized.coverage.failed_chunks > 0;
  const blockedByFindings =
    findings.length > 0 && config.blockOnKeyIssues !== false;
  const blockedBySecurity =
    badSecurity && config.blockOnSecurityConcerns !== false;
  const blockedByPartial = partial && config.blockOnPartial === true;
  const blockedByScore =
    config.minScore !== undefined &&
    (normalized.score === undefined || normalized.score < config.minScore);

  return {
    approved: !(
      report.review_skipped !== undefined ||
      blockedByFindings ||
      blockedBySecurity ||
      blockedByPartial ||
      blockedByScore
    ),
    findings,
    partial,
    score: normalized.score,
    risk: normalized.risk,
    tests: normalized.tests,
  };
};

/** Feedback injected into the fixer prompt, including non-finding blockers. */
export const formatReviewFeedback = (
  report: PrAgentReport,
  policy: ReviewPolicy,
): string => {
  const lines = [...policy.findings];
  const normalized = normalizeReport(report);
  if (hasSecurityConcerns(normalized.security)) {
    lines.push(
      `- Security concern: ${asText(normalized.security) || "reported"}`,
    );
  }
  if (policy.partial) {
    const notReviewed = normalized.coverage.files_not_reviewed;
    const partial = normalized.coverage.files_partially_reviewed;
    const parts: string[] = [];
    if (partial.length > 0) {
      parts.push(`partially reviewed: ${partial.join(", ")}`);
    }
    if (notReviewed.length > 0) {
      parts.push(`not reviewed: ${notReviewed.join(", ")}`);
    }
    if (normalized.coverage.failed_chunks > 0) {
      parts.push(
        `${String(normalized.coverage.failed_chunks)} failed chunk(s)`,
      );
    }
    lines.push(`- Partial review: ${parts.join("; ")}`);
  }
  return lines.length > 0
    ? lines.join("\n")
    : "- No actionable findings were reported.";
};

/** Files written for one review attempt. */
export interface PrAgentReviewPaths {
  readonly patchPath: string;
  readonly attemptDir: string;
  readonly reportPath: string;
  readonly jsonPath: string;
}

export const prAgentReviewPaths = (params: {
  readonly cwd: string;
  readonly orchestrationId: string;
  readonly taskKey: string;
  readonly attempt: number;
}): PrAgentReviewPaths => {
  const directory = resolve(
    params.cwd,
    ".sandcastle",
    "reviews",
    params.orchestrationId,
  );
  const prefix = params.taskKey.replaceAll(/[^\w.-]+/gu, "-");
  const attemptDir = join(directory, `${prefix}-${params.attempt}`);
  return {
    patchPath: join(directory, `${prefix}-${params.attempt}.patch`),
    attemptDir,
    reportPath: join(attemptDir, "review.md"),
    jsonPath: join(attemptDir, "review.json"),
  };
};

/** Inputs needed to review one deliverable attempt. */
export interface PrAgentReviewRequest {
  readonly cwd: string;
  readonly worktreePath: string;
  readonly branch: string;
  readonly vcs: "git" | "jj";
  /** Git: the host HEAD SHA captured before work. jj: the workspace base revision. */
  readonly baseRef: string;
  readonly orchestrationId: string;
  readonly taskKey: string;
  readonly taskTitle: string;
  readonly taskBody: string;
  readonly acceptance: readonly string[];
  readonly attempt: number;
  readonly signal?: AbortSignal;
}

/** Everything the orchestration needs from one review attempt. */
export interface PrAgentReviewResult {
  /** Empty patch. No PR-Agent process was started. */
  readonly skipped?: true;
  readonly report: PrAgentReport;
  readonly policy: ReviewPolicy;
  readonly feedback: string;
  readonly paths: PrAgentReviewPaths;
  readonly patchPath: string;
  readonly reportPath: string;
}

/**
 * Host-owned PR-Agent config. `use_repo_settings_file=false` is belt and
 * braces: plain-diff mode already ignores repository settings.
 */
const HOST_CONFIG = `[config]
use_repo_settings_file = false
use_global_settings_file = false
verbosity_level = 0

[pr_reviewer]
require_score_review = true
require_risk_assessment = true
require_priority_files = true
require_security_review = true
require_tests_review = true
`;

const hostConfigPath = (): string =>
  join(tmpdir(), "sandcastle-pr-agent", "host-config.toml");

const ensureHostConfig = (): Promise<string> => {
  const path = hostConfigPath();
  return mkdir(dirname(path), { recursive: true })
    .then(() => writeFile(path, HOST_CONFIG, "utf8"))
    .then(() => path);
};

/** Resolve PR-Agent's environment from the orchestrated workspace, falling back
 *  to the host process's own `.sandcastle/.env`. PR-Agent is a host-level tool,
 *  so its credentials may live with the dashboard rather than with the project.
 *  Workspace values win when both declare the same key. */
const resolvePrAgentEnv = (
  workspaceCwd: string,
): Effect.Effect<Record<string, string>, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const workspace = yield* resolveEnv(workspaceCwd);
    const hostCwd = process.cwd();
    if (workspaceCwd === hostCwd) {
      return workspace;
    }
    const host = yield* resolveEnv(hostCwd);
    return { ...host, ...workspace };
  });

/** Build the host environment for PR-Agent, merging .sandcastle/.env and stripping
 *  any variable that could redirect PR-Agent to a repository config. */
const prAgentEnv = (
  resolved: Record<string, string> = {},
): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env, ...resolved };
  // Use one credential for PR-Agent settings and LiteLLM's environment.
  // A configured gateway key must not be replaced by the OpenCode fallback.
  const credential =
    resolved.OPENAI__KEY ||
    resolved.OPENAI_API_KEY ||
    env.OPENAI__KEY ||
    env.OPENAI_API_KEY ||
    env.OPENCODE_API_KEY;
  if (credential !== undefined && credential !== "") {
    env.OPENAI__KEY = credential;
    env.OPENAI_API_KEY = credential;
  }
  const goBase = "https://opencode.ai/inference/go/openai/v1";
  const configuredBase =
    env.OPENAI__API_BASE || env.OPENAI_BASE_URL || env.OPENAI_API_BASE;
  if (
    configuredBase === undefined &&
    credential !== undefined &&
    credential === env.OPENCODE_API_KEY
  ) {
    env.OPENAI__API_BASE = goBase;
  }
  const usingGo = (env.OPENAI__API_BASE || configuredBase) === goBase;
  if (usingGo && env.CONFIG__MODEL === undefined) {
    env.CONFIG__MODEL = "openai/deepseek-v4.1-flash";
  }
  // PR-Agent does not know this model's 1M-token window from LiteLLM metadata,
  // so give it an explicit budget unless the host configured one.
  if (
    env.CONFIG__MODEL !== undefined &&
    env.CONFIG__CUSTOM_MODEL_MAX_TOKENS === undefined
  ) {
    env.CONFIG__CUSTOM_MODEL_MAX_TOKENS = "1000000";
  }
  if (usingGo && env.LITELLM__EXTRA_HEADERS === undefined) {
    env.LITELLM__EXTRA_HEADERS = JSON.stringify({
      "x-opencode-session": "sandcastle",
    });
  }
  // Never let a repository redirect PR-Agent's config loading.
  delete env.PR_AGENT_CONFIG_FILE;
  delete env.PR_AGENT_EXTRA_CONFIG_URL;
  delete env.PR_AGENT_CONFIG_BRANCH;
  return env;
};

const redactPrAgentOutput = (
  output: string,
  env: NodeJS.ProcessEnv,
): string => {
  const clean = stripVTControlCharacters(output)
    .replaceAll(/\bBearer\s+[^\s"'<>]+/giu, "Bearer <redacted>")
    .replaceAll(/\b(?:thk_(?:live|test)_|sk-)[a-z0-9_.-]+/giu, "<redacted>");
  const values = Object.entries(env).flatMap(([name, value]) =>
    /key|token|secret|password|credential|authorization/iu.test(name) &&
    value !== undefined &&
    value.length >= 4
      ? [value]
      : [],
  );
  return values.reduce(
    (text, value) => text.replaceAll(value, "<redacted>"),
    clean,
  );
};

const runProcess = (
  bin: string,
  args: readonly string[],
  cwd: string,
  signal?: AbortSignal,
  env?: NodeJS.ProcessEnv,
): Promise<string> =>
  new Promise((done, fail) => {
    const childEnv = env ?? prAgentEnv();
    execFile(
      bin,
      [...args],
      {
        cwd,
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        timeout: 10 * 60 * 1000,
        ...(signal === undefined ? {} : { signal }),
        env: childEnv,
      },
      (error, stdout, stderr) => {
        if (error) {
          fail(
            new Error(
              redactPrAgentOutput(stderr + "\n" + stdout, childEnv).trim() ||
                `${bin} exited with ${String(error.code ?? error.signal ?? "an error")}.`,
            ),
          );
          return;
        }
        done(redactPrAgentOutput(stdout, childEnv));
      },
    );
  });

/** Export the branch diff via the existing VCS seams. No clean tree is needed. */
const exportDiff = (
  request: PrAgentReviewRequest,
  patchPath: string,
): Effect.Effect<string, OrchestrateError> =>
  Effect.gen(function* () {
    const diff =
      request.vcs === "git"
        ? yield* hostGit(
            // `--no-ext-diff` outranks the hardened empty `diff.external`
            // (which git would otherwise try to execute) and any external
            // driver the repository configures. `--no-textconv` keeps
            // review patches to the bytes actually committed.
            [
              "diff",
              "--no-ext-diff",
              "--no-textconv",
              `${request.baseRef}...${request.branch}`,
            ],
            request.worktreePath,
          ).pipe(
            Effect.mapError(
              (error) =>
                new OrchestrateError({
                  message: `Could not diff ${request.branch}: ${describeError(error)}`,
                }),
            ),
          )
        : yield* jjBranchDiff(request);
    yield* Effect.tryPromise({
      try: async () => {
        await mkdir(dirname(patchPath), { recursive: true });
        await writeFile(patchPath, diff, "utf8");
      },
      catch: (error) =>
        new OrchestrateError({
          message: `Could not write diff ${patchPath}: ${describeError(error)}`,
        }),
    });
    return diff;
  });

/** jj workspaces have no task branch checked out, so name the current rev. */
const jjBranchDiff = (
  request: PrAgentReviewRequest,
): Effect.Effect<string, OrchestrateError> =>
  Effect.gen(function* () {
    const runner = jjCommandRunnerService();
    const cwd = request.worktreePath;
    const target = yield* runner
      .run(["bookmark", "set", request.branch, "-r", "@"], cwd)
      .pipe(
        Effect.as(request.branch),
        Effect.orElseSucceed(() => "@"),
      );
    return yield* runner
      .run(["diff", "--from", request.baseRef, "--to", target], cwd)
      .pipe(
        Effect.mapError(
          (error) =>
            new OrchestrateError({
              message: `Could not diff ${request.branch}: ${describeError(error)}`,
            }),
        ),
      );
  });

/** Parse the JSON report; PR-Agent writes it to `--json-output`. */
const readReport = (
  jsonPath: string,
): Effect.Effect<PrAgentReport, OrchestrateError> =>
  Effect.gen(function* () {
    const text = yield* Effect.tryPromise({
      try: () => readFile(jsonPath, "utf8"),
      catch: (error) =>
        new OrchestrateError({
          message: `Could not read review JSON ${jsonPath}: ${describeError(error)}`,
        }),
    });
    return yield* Effect.try({
      try: () => {
        const parsed: unknown = JSON.parse(text);
        return parsed as PrAgentReport;
      },
      catch: (error) =>
        new OrchestrateError({
          message: `Invalid review JSON ${jsonPath}: ${describeError(error)}`,
        }),
    });
  });

/**
 * Run one PR-Agent review on the host. Spawns `PR_AGENT_BIN` (default
 * `pr-agent`) with cwd = task worktree, and persists the patch, `review.md`
 * and `review.json` before applying the policy.
 */
export const runPrAgentReview = (
  request: PrAgentReviewRequest,
): Effect.Effect<PrAgentReviewResult, OrchestrateError> =>
  Effect.gen(function* () {
    const paths = prAgentReviewPaths({
      cwd: request.cwd,
      orchestrationId: request.orchestrationId,
      taskKey: request.taskKey,
      attempt: request.attempt,
    });
    yield* Effect.tryPromise({
      try: () => mkdir(paths.attemptDir, { recursive: true }),
      catch: (error) =>
        new OrchestrateError({
          message: `Could not create review directory: ${describeError(error)}`,
        }),
    });
    const diff = yield* exportDiff(request, paths.patchPath);
    if (diff.trim() === "") {
      const reason =
        "No changes to review. The task branch has no patch against the orchestration base.";
      const report = { review_skipped: reason } satisfies PrAgentReport;
      yield* Effect.tryPromise({
        try: () =>
          Promise.all([
            writeFile(paths.jsonPath, JSON.stringify(report), "utf8"),
            writeFile(
              paths.reportPath,
              `# Review skipped\n\n${reason}\n`,
              "utf8",
            ),
          ]),
        catch: (error) =>
          new OrchestrateError({
            message: `Could not write skipped review report: ${describeError(error)}`,
          }),
      });
      return {
        skipped: true,
        report,
        policy: reviewPolicy(report),
        feedback: reason,
        paths,
        patchPath: paths.patchPath,
        reportPath: paths.reportPath,
      } satisfies PrAgentReviewResult;
    }
    const resolvedEnv = yield* resolvePrAgentEnv(request.cwd);
    const env = prAgentEnv(resolvedEnv);
    const configPath = yield* Effect.tryPromise({
      try: ensureHostConfig,
      catch: (error) =>
        new OrchestrateError({
          message: `Could not write host PR-Agent config: ${describeError(error)}`,
        }),
    });

    const description = [
      request.taskBody,
      "## Acceptance criteria",
      ...request.acceptance.map((item) => `- ${item}`),
    ]
      .filter((line) => line.trim().length > 0)
      .join("\n");
    const args = [
      "--diff-file",
      paths.patchPath,
      "--output",
      paths.reportPath,
      "--json-output",
      paths.jsonPath,
      "--extra_config_url",
      configPath,
      "review",
      `--plain_diff.title=${request.taskTitle}`,
      `--plain_diff.description=${description}`,
    ];
    const output = yield* Effect.tryPromise({
      try: () =>
        runProcess(
          prAgentBinary(),
          args,
          request.worktreePath,
          request.signal,
          env,
        ),
      catch: (error) =>
        new OrchestrateError({
          message: `PR-Agent review failed: ${describeError(error)}`,
        }),
    });

    // PR-Agent logs tool failures and still exits 0, so the JSON artifact is
    // the only reliable signal that a review happened.
    const hasJson = yield* Effect.promise(() =>
      access(paths.jsonPath).then(
        () => true,
        () => false,
      ),
    );
    if (!hasJson) {
      const tail = output.trim().split("\n").slice(-6).join("\n");
      return yield* Effect.fail(
        new OrchestrateError({
          message: `PR-Agent produced no review JSON${tail === "" ? "" : `:\n${tail}`}`,
        }),
      );
    }

    const report = yield* readReport(paths.jsonPath);
    yield* Effect.tryPromise({
      try: async () => {
        try {
          await readFile(paths.reportPath, "utf8");
        } catch {
          // Older versions print the report but do not honour --output.
          await writeFile(paths.reportPath, "", "utf8");
        }
      },
      catch: (error) =>
        new OrchestrateError({
          message: `Could not write review report: ${describeError(error)}`,
        }),
    });
    const policy = reviewPolicy(report);
    return {
      report,
      policy,
      feedback: formatReviewFeedback(report, policy),
      paths,
      patchPath: paths.patchPath,
      reportPath: paths.reportPath,
    };
  }).pipe(Effect.provide(NodeFileSystem.layer));

/** Result of the cached `pr-agent doctor` preflight. */
export interface PrAgentDoctorResult {
  readonly available: boolean;
  readonly bin: string;
  readonly output: string;
  readonly checkedAt: string;
}

/** Run `pr-agent doctor` outside the repository so no repo config is read. */
export const prAgentDoctor = (
  options: { readonly cwd?: string; readonly bin?: string } = {},
): Promise<PrAgentDoctorResult> => {
  const bin = options.bin ?? prAgentBinary();
  // Resolve env from the workspace (then the host), but run `pr-agent` from a
  // neutral directory so no repository `.pr_agent.toml` is ever loaded.
  const envRoot = options.cwd ?? process.cwd();
  const processCwd = tmpdir();
  return (async () => {
    let resolved: Record<string, string> = {};
    try {
      resolved = await Effect.runPromise(
        resolvePrAgentEnv(envRoot).pipe(Effect.provide(NodeFileSystem.layer)),
      );
    } catch {
      resolved = {};
    }
    const env = prAgentEnv(resolved);
    try {
      await runProcess(bin, ["doctor"], processCwd, undefined, env);
      return {
        available: true,
        bin,
        output: "PR-Agent model check passed.",
        checkedAt: new Date().toISOString(),
      };
    } catch (error) {
      return {
        available: false,
        bin,
        output: reviewCheckFailure(describeError(error)),
        checkedAt: new Date().toISOString(),
      };
    }
  })();
};
