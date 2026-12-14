import { FileSystem } from "@effect/platform";
import { Effect } from "effect";
import { resolve } from "node:path";
import type { SandcastleDashboard } from "./dashboard/types.js";
import { Display } from "./kiln/display/Display.js";
import {
  describeError,
  OrchestrateError,
  readOrchestrateConfigFile,
} from "./orchestrate/index.js";
import type { OrchestrateFlags } from "./orchestrate/index.js";
import { orchestrateRepo } from "./OrchestrateServiceRun.js";
import { nowDate } from "./OrchestrateServiceShared.js";

interface PromptOrchestrateOptions {
  readonly cwd: string;
  readonly prompt: string;
  readonly taskFile?: string;
  readonly flags: OrchestrateFlags;
  readonly name?: string;
  readonly dashboard?: SandcastleDashboard;
  /** Stable id for this orchestration; generated when omitted. */
  readonly orchestrationId?: string;
  readonly signal?: AbortSignal;
}

const writePromptDocument = (
  options: PromptOrchestrateOptions,
): Effect.Effect<string, OrchestrateError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const fileConfig = yield* readOrchestrateConfigFile(options.cwd);
    if (fileConfig === undefined) {
      return yield* new OrchestrateError({
        message: `No .sandcastle/config.json found in ${options.cwd}. Run \`kiln init\` first.`,
      });
    }
    const dir = resolve(options.cwd, ".sandcastle");
    yield* fs
      .makeDirectory(dir, { recursive: true })
      .pipe(Effect.orElseSucceed(() => undefined));
    const taskFile =
      options.taskFile ??
      `.sandcastle/orchestrate-${(yield* nowDate).getTime()}.md`;
    const taskPath = resolve(options.cwd, taskFile);
    yield* fs.writeFileString(taskPath, options.prompt).pipe(
      Effect.mapError(
        (error) =>
          new OrchestrateError({
            message: `Could not write task document: ${describeError(error)}`,
          }),
      ),
    );
    return taskFile;
  });

/**
 * Run an orchestration from an inline prompt. Writes the prompt to a temp file
 * under `.sandcastle/` and delegates to {@link orchestrateRepo}.
 */
export const orchestratePrompt = (
  options: PromptOrchestrateOptions,
): Effect.Effect<void, OrchestrateError, FileSystem.FileSystem | Display> =>
  Effect.gen(function* () {
    const display = yield* Display;
    const taskFile = yield* writePromptDocument(options);
    if (options.name !== undefined && options.name !== "") {
      yield* display.status(`Orchestration: ${options.name}`, "info");
    }
    return yield* orchestrateRepo({
      cwd: options.cwd,
      taskFile,
      flags: options.flags,
      name: options.name,
      dashboard: options.dashboard,
      signal: options.signal,
      ...(options.orchestrationId === undefined
        ? {}
        : { orchestrationId: options.orchestrationId }),
    });
  });
