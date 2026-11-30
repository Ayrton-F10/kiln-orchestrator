import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { resolve } from "node:path";
import type { DashboardRun, SandcastleDashboard } from "./dashboard/types.js";
import {
  assertCleanWorkingTree,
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
import { parseDirectTaskDocument } from "./orchestrate/scheduler.js";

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
    const fileConfig = yield* readOrchestrateConfigFile(cwd);
    if (fileConfig === undefined) {
      return yield* new OrchestrateError({
        message: `No .sandcastle/config.json found in ${cwd}. Run \`kiln init\` first.`,
      });
    }
    const taskPath = resolve(cwd, taskFile);
    const taskDocument = yield* readTaskDocument(fs, taskPath);
    const detectedVcs = yield* detectVcs(cwd);
    const config = resolveOrchestrateConfig({
      flags,
      file: fileConfig,
      detectedVcs,
    });
    if (retryRun === undefined) {
      yield* assertCleanWorkingTree(cwd, config.vcs);
    }
    const { bookmark } = flags;
    yield* validateBookmark(config, bookmark);
    const directTask = yield* parseDirectTask(flags, taskDocument);
    return { config, taskDocument, directTask, bookmark };
  });
