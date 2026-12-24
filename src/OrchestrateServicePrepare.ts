import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { resolve } from "node:path";

import type { DashboardRun, SandcastleDashboard } from "./dashboard/types.js";
import {
  assertCleanWorkingTree,
  createCascadeGateway,
  describeCascadeError,
  describeError,
  detectVcs,
  OrchestrateError,
  readOrchestrateConfigFile,
  resolveOrchestrateConfig,
} from "./orchestrate/index.js";
import type {
  OrchestrateConfig,
  OrchestrateFlags,
  OrchestrateTask,
} from "./orchestrate/index.js";
import { validateOrchestrationChoices } from "./orchestrate/providers.js";
import { parseDirectTaskDocument } from "./orchestrate/scheduler.js";
import { hostGit } from "./kiln/adapters/hostGit.js";

const validateCascadeSetup = (
  config: OrchestrateConfig,
): string | undefined => {
  if (config.cascade === undefined) {
    return undefined;
  }
  try {
    createCascadeGateway({
      config: config.cascade,
      agent: config.agent,
      sandbox: config.sandbox,
    });
    return undefined;
  } catch (error) {
    return describeCascadeError(error);
  }
};

/** What the CLI passes to the orchestration service. */
export interface OrchestrateRepoOptions {
  readonly cwd: string;
  readonly taskFile: string;
  readonly flags: OrchestrateFlags;
  readonly name?: string;
  /** When provided, reuse this dashboard instead of starting a new one (web mode). */
  readonly dashboard?: SandcastleDashboard;
  /** Stable id for this orchestration; generated when omitted. */
  readonly orchestrationId?: string;
  readonly retryRun?: DashboardRun;
  readonly signal?: AbortSignal;
}

export interface PreparedOrchestration {
  readonly config: OrchestrateConfig;
  readonly taskDocument: string;
  readonly directTask: OrchestrateTask | undefined;
  readonly bookmark: string | undefined;
}

export interface OrchestrationStateOptions {
  readonly cwd: string;
  readonly flags: OrchestrateFlags;
  /** A retry resumes an orchestration that already passed the clean-tree check. */
  readonly retryRun?: DashboardRun;
}

const readTaskDocument = (
  fs: FileSystem.FileSystem,
  taskPath: string,
): Effect.Effect<string, OrchestrateError> =>
  fs.readFileString(taskPath).pipe(
    Effect.mapError(
      (error) =>
        new OrchestrateError({
          message: `Could not read task document ${taskPath}: ${describeError(error)}`,
        }),
    ),
  );

const validateBookmark = (
  config: OrchestrateConfig,
  bookmark: string | undefined,
): Effect.Effect<void, OrchestrateError> => {
  if (
    bookmark === undefined ||
    (config.vcs === "jj" && /^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/u.test(bookmark))
  ) {
    return Effect.void;
  }
  return Effect.fail(
    new OrchestrateError({
      message:
        "An integration bookmark requires Jujutsu and a valid bookmark name.",
    }),
  );
};

const parseDirectTask = (
  flags: OrchestrateFlags,
  taskDocument: string,
): Effect.Effect<OrchestrateTask | undefined, OrchestrateError> => {
  if (flags.direct !== true) {
    return Effect.sync(() => undefined);
  }
  return Effect.try({
    try: () => parseDirectTaskDocument(taskDocument),
    catch: (error) =>
      new OrchestrateError({
        message: `Invalid direct task: ${describeError(error)}`,
      }),
  });
};

/** Reject a Git repository that has no commit yet. */
export const validateGitHead = (
  cwd: string,
): Effect.Effect<void, OrchestrateError> =>
  hostGit(["rev-parse", "--verify", "HEAD"], cwd).pipe(
    Effect.mapError(
      () =>
        new OrchestrateError({
          message:
            "The Git repository has no commits yet. Make an initial commit before orchestrating.",
        }),
    ),
    Effect.asVoid,
  );

/**
 * Validate the state an orchestration needs before it starts and return the
 * resolved config. The dashboard calls this before it reports a launch, so a
 * rejected launch is answered to the caller instead of becoming a failed
 * planner run with no plan to show.
 */
export const validateOrchestrationState = (
  options: OrchestrationStateOptions,
): Effect.Effect<OrchestrateConfig, OrchestrateError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const { cwd, flags, retryRun } = options;
    const fileConfig = yield* readOrchestrateConfigFile(cwd);
    if (fileConfig === undefined) {
      return yield* new OrchestrateError({
        message: `No .sandcastle/config.json found in ${cwd}. Run \`kiln init\` first.`,
      });
    }
    const detectedVcs = yield* detectVcs(cwd);
    const config = resolveOrchestrateConfig({
      flags,
      file: fileConfig,
      detectedVcs,
    });
    const choiceError = validateOrchestrationChoices(config);
    if (choiceError !== undefined) {
      return yield* new OrchestrateError({ message: choiceError });
    }
    if (config.cascade !== undefined) {
      const cascadeError = validateCascadeSetup(config);
      if (cascadeError !== undefined) {
        return yield* new OrchestrateError({ message: cascadeError });
      }
    }
    if (retryRun === undefined && config.vcs === "git") {
      yield* validateGitHead(cwd);
    }
    if (retryRun === undefined) {
      yield* assertCleanWorkingTree(cwd, config.vcs);
    }
    yield* validateBookmark(config, flags.bookmark);
    return config;
  });

export const prepareOrchestration = (
  options: OrchestrateRepoOptions,
): Effect.Effect<
  PreparedOrchestration,
  OrchestrateError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const { cwd, flags, taskFile, retryRun } = options;
    const fs = yield* FileSystem.FileSystem;
    const config = yield* validateOrchestrationState({
      cwd,
      flags,
      ...(retryRun === undefined ? {} : { retryRun }),
    });
    const taskPath = resolve(cwd, taskFile);
    const taskDocument = yield* readTaskDocument(fs, taskPath);
    const directTask = yield* parseDirectTask(flags, taskDocument);
    return { config, taskDocument, directTask, bookmark: flags.bookmark };
  });
