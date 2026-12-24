/**
 * Running one PR-Agent review on the host.
 *
 * PR-Agent runs with the task worktree as its cwd, in plain-diff mode: no
 * hosted PR, no platform token and no clean working tree required. The diff and
 * both reports are written under `.sandcastle/reviews/`, and the verdict is
 * decided by the pure `reviewPolicy`.
 */

import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { Effect, Schema } from "effect";
import { describeError, OrchestrateError } from "./config.js";
import { exportDiff } from "./pr-agent-diff.js";
import {
  ensureHostConfig,
  prAgentBinary,
  prAgentEnv,
  resolvePrAgentEnv,
} from "./pr-agent-env.js";
import type {
  PrAgentReviewPaths,
  PrAgentReviewRequest,
} from "./pr-agent-paths.js";
import { prAgentReviewPaths } from "./pr-agent-paths.js";
import { runProcess } from "./pr-agent-process.js";
import type { PrAgentReport, ReviewPolicy } from "./pr-agent-report.js";
import {
  asPrAgentReport,
  formatReviewFeedback,
  reviewPolicy,
} from "./pr-agent-report.js";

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

const orchestrateError = (message: string): OrchestrateError =>
  new OrchestrateError({ message });

/** Parse the JSON report; PR-Agent writes it to `--json-output`. */
const readReport = (
  jsonPath: string,
): Effect.Effect<PrAgentReport, OrchestrateError> =>
  Effect.gen(function* () {
    const text = yield* Effect.tryPromise({
      try: () => readFile(jsonPath, "utf8"),
      catch: (error) =>
        orchestrateError(
          `Could not read review JSON ${jsonPath}: ${describeError(error)}`,
        ),
    });
    const parsed = yield* Schema.decodeUnknown(
      Schema.parseJson(Schema.Unknown),
    )(text).pipe(
      Effect.mapError((error) =>
        orchestrateError(
          `Invalid review JSON ${jsonPath}: ${describeError(error)}`,
        ),
      ),
    );
    return asPrAgentReport(parsed);
  });

const encodeReport = (
  report: PrAgentReport,
): Effect.Effect<string, OrchestrateError> =>
  Schema.encode(Schema.parseJson(Schema.Unknown))(report).pipe(
    Effect.mapError((error) =>
      orchestrateError(`Could not encode review JSON: ${describeError(error)}`),
    ),
  );

const SKIPPED_REASON =
  "No changes to review. The task branch has no patch against the orchestration base.";

const writeSkippedReview = (
  paths: PrAgentReviewPaths,
): Effect.Effect<PrAgentReviewResult, OrchestrateError> =>
  Effect.gen(function* () {
    const report: PrAgentReport = { review_skipped: SKIPPED_REASON };
    const json = yield* encodeReport(report);
    yield* Effect.tryPromise({
      try: () =>
        Promise.all([
          writeFile(paths.jsonPath, json, "utf8"),
          writeFile(
            paths.reportPath,
            `# Review skipped\n\n${SKIPPED_REASON}\n`,
            "utf8",
          ),
        ]),
      catch: (error) =>
        orchestrateError(
          `Could not write skipped review report: ${describeError(error)}`,
        ),
    });
    return {
      skipped: true,
      report,
      policy: reviewPolicy(report),
      feedback: SKIPPED_REASON,
      paths,
      patchPath: paths.patchPath,
      reportPath: paths.reportPath,
    } satisfies PrAgentReviewResult;
  });

const writeHostConfig = (): Effect.Effect<string, OrchestrateError> =>
  Effect.tryPromise({
    try: ensureHostConfig,
    catch: (error) =>
      orchestrateError(
        `Could not write host PR-Agent config: ${describeError(error)}`,
      ),
  });

const reviewArgs = (
  request: PrAgentReviewRequest,
  paths: PrAgentReviewPaths,
  configPath: string,
): readonly string[] => {
  const description = [
    request.taskBody,
    "## Acceptance criteria",
    ...request.acceptance.map((item) => `- ${item}`),
  ]
    .filter((line) => line.trim().length > 0)
    .join("\n");
  return [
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
};

/**
 * PR-Agent logs tool failures and still exits 0, so the JSON artifact is the
 * only reliable signal that a review happened.
 */
const requireJsonArtifact = (
  paths: PrAgentReviewPaths,
  output: string,
): Effect.Effect<void, OrchestrateError> =>
  Effect.gen(function* () {
    const hasJson = yield* Effect.promise(() =>
      access(paths.jsonPath).then(
        () => true,
        () => false,
      ),
    );
    if (hasJson) {
      return;
    }
    const tail = output.trim().split("\n").slice(-6).join("\n");
    const detail = tail.length > 0 ? `:\n${tail}` : "";
    return yield* orchestrateError(`PR-Agent produced no review JSON${detail}`);
  });

const readExistingReport = (
  reportPath: string,
): Effect.Effect<void, OrchestrateError> =>
  Effect.tryPromise({
    try: () => readFile(reportPath, "utf8").then(() => undefined),
    catch: (error) =>
      orchestrateError(
        `Could not read review report ${reportPath}: ${describeError(error)}`,
      ),
  });

const writeEmptyReport = (
  reportPath: string,
): Effect.Effect<void, OrchestrateError> =>
  Effect.tryPromise({
    try: () => writeFile(reportPath, "", "utf8"),
    catch: (error) =>
      orchestrateError(
        `Could not write review report: ${describeError(error)}`,
      ),
  });

/** Older versions print the report but do not honour `--output`. */
const ensureReportFile = (
  paths: PrAgentReviewPaths,
): Effect.Effect<void, OrchestrateError> =>
  readExistingReport(paths.reportPath).pipe(
    Effect.catchAll(() => writeEmptyReport(paths.reportPath)),
  );

const reviewWithPrAgent = (params: {
  readonly request: PrAgentReviewRequest;
  readonly paths: PrAgentReviewPaths;
  readonly envOverrides: Readonly<Record<string, string>>;
  readonly omitEnvNames: readonly string[];
}): Effect.Effect<PrAgentReviewResult, OrchestrateError> =>
  Effect.gen(function* () {
    const { request, paths, envOverrides, omitEnvNames } = params;
    const resolvedEnv = yield* Effect.promise(() =>
      resolvePrAgentEnv(request.cwd),
    );
    const configPath = yield* writeHostConfig();
    const omitted = new Set(
      omitEnvNames.filter((name) => !Object.hasOwn(envOverrides, name)),
    );
    const env = Object.fromEntries(
      Object.entries(prAgentEnv({ ...resolvedEnv, ...envOverrides })).filter(
        ([name]) => !omitted.has(name),
      ),
    );
    const output = yield* runProcess({
      bin: prAgentBinary(),
      args: reviewArgs(request, paths, configPath),
      cwd: request.worktreePath,
      env,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    });
    yield* requireJsonArtifact(paths, output);
    const report = yield* readReport(paths.jsonPath);
    yield* ensureReportFile(paths);
    const policy = reviewPolicy(report);
    return {
      report,
      policy,
      feedback: formatReviewFeedback(report, policy),
      paths,
      patchPath: paths.patchPath,
      reportPath: paths.reportPath,
    };
  });

/**
 * Run one PR-Agent review on the host. Spawns `PR_AGENT_BIN` (default
 * `pr-agent`) with cwd = task worktree, and persists the patch, `review.md`
 * and `review.json` before applying the policy.
 */
export const runPrAgentReview = (
  request: PrAgentReviewRequest,
  options?: {
    readonly env?: Readonly<Record<string, string>>;
    readonly omitEnvNames?: readonly string[];
  },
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
        orchestrateError(
          `Could not create review directory: ${describeError(error)}`,
        ),
    });
    const diff = yield* exportDiff(request, paths.patchPath);
    if (diff.trim() === "") {
      return yield* writeSkippedReview(paths);
    }
    return yield* reviewWithPrAgent({
      request,
      paths,
      envOverrides: options?.env ?? {},
      omitEnvNames: options?.omitEnvNames ?? [],
    });
  });
