import { FileSystem } from "@effect/platform";
import { Data, Effect } from "effect";
import { join } from "node:path";
import { z } from "zod";
import { defaultSandboxProvider, getAgent } from "../InitService.js";
import { jjCommandRunnerService } from "../JjWorkspaceManager.js";
import type { PackageCacheSetting } from "../packageCaches.js";
import * as WorktreeManager from "../WorktreeManager.js";
import { detectRepoVcs } from "../vcs.js";
import type { Vcs } from "../vcs.js";

/** A failure that stops the orchestration before it can finish. */
export class OrchestrateError extends Data.TaggedError("OrchestrateError")<{
  readonly message: string;
}> {}

/** Which review engine guards tasks in the review phase. */
export type ReviewAgent = "builtin" | "pr-agent";

/** Flags accepted by `sandcastle orchestrate`. All are optional overrides. */
export interface OrchestrateFlags {
  readonly agents?: number;
  readonly agent?: string;
  readonly model?: string;
  readonly sandbox?: string;
  readonly vcs?: "git" | "jj";
  readonly port?: number;
  readonly maxIterations?: number;
  readonly reviewAgent?: ReviewAgent;
}

/** The subset of `.sandcastle/config.json` that orchestration consumes. */
export interface OrchestrateFileConfig {
  readonly agent?: string;
  readonly model?: string;
  readonly sandboxProvider?: string;
  readonly issueTracker?: string;
  readonly template?: string;
  readonly vcs?: "git" | "jj";
  readonly reviewAgent?: ReviewAgent;
  /** The package caches the project shares with its sandboxes. */
  readonly packageCaches?: PackageCacheSetting;
}

/** A fully resolved configuration: flags beat file, file beats defaults. */
export interface OrchestrateConfig {
  readonly agents: number;
  readonly agent: string;
  readonly model: string;
  readonly sandbox: string;
  readonly issueTracker: string | undefined;
  readonly template: string | undefined;
  readonly vcs: "git" | "jj";
  readonly port: number | undefined;
  readonly maxIterations: number;
  readonly reviewAgent: ReviewAgent;
  /** The package caches the project's sandboxes share with the host. */
  readonly packageCaches: PackageCacheSetting | undefined;
}

/** One deliverable in the planner's dependency graph. */
export interface OrchestrateTask {
  readonly key: string;
  readonly title: string;
  readonly body: string;
  readonly acceptance: readonly string[];
  readonly dependsOn: readonly string[];
  readonly branch: string;
}

/** Where one task ended up, for the final summary table. */
export interface OrchestrateTaskResult {
  readonly task: OrchestrateTask;
  readonly status: "completed" | "failed" | "blocked";
  readonly review: "approved" | "changes requested" | "not reviewed";
  readonly branch: string;
  readonly detail?: string;
  readonly reviewSkipped?: boolean;
  readonly noChanges?: boolean;
}

const DEFAULT_AGENT = "opencode";
const DEFAULT_AGENTS = 4;
const DEFAULT_MAX_ITERATIONS = 10;
const DEFAULT_REVIEW_AGENT: ReviewAgent = "pr-agent";

const configPath = (cwd: string): string =>
  join(cwd, ".sandcastle", "config.json");

const configFileSchema = z.object({
  agent: z.string().optional(),
  model: z.string().optional(),
  sandboxProvider: z.string().optional(),
  issueTracker: z.string().optional(),
  template: z.string().optional(),
  vcs: z.enum(["git", "jj"]).optional(),
  reviewAgent: z.enum(["builtin", "pr-agent"]).optional(),
  packageCaches: z.union([z.boolean(), z.array(z.string())]).optional(),
});

export const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Read `.sandcastle/config.json`, or nothing when `init` never wrote one. */
export const readOrchestrateConfigFile = (
  cwd: string,
): Effect.Effect<
  OrchestrateFileConfig | undefined,
  OrchestrateError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = configPath(cwd);
    const exists = yield* fs
      .exists(path)
      .pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      return undefined;
    }
    const text = yield* fs.readFileString(path).pipe(
      Effect.mapError(
        (error) =>
          new OrchestrateError({
            message: `Could not read ${configPath(cwd)}: ${describeError(error)}`,
          }),
      ),
    );
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      return yield* new OrchestrateError({
        message: `${configPath(cwd)} is not valid JSON: ${describeError(error)}`,
      });
    }
    const result = configFileSchema.safeParse(parsed);
    if (!result.success) {
      return yield* new OrchestrateError({
        message: `${configPath(cwd)} is invalid: ${result.error.message}`,
      });
    }
    return result.data;
  });

const first = (
  ...values: readonly (string | undefined)[]
): string | undefined =>
  values.find((value) => value !== undefined && value !== "");

const resolveAgent = (
  flags: OrchestrateFlags,
  file: OrchestrateFileConfig,
): string => first(flags.agent, file.agent) ?? DEFAULT_AGENT;

/**
 * A config-file model is tied to a config-file agent. Only an explicit
 * `--agent` that switches away from that agent should discard it; a model
 * without an agent in the file still applies to the effective agent.
 */
const resolveModel = (
  flags: OrchestrateFlags,
  file: OrchestrateFileConfig,
  agent: string,
): string => {
  const switchesAgent =
    flags.agent !== undefined &&
    file.agent !== undefined &&
    flags.agent !== file.agent;
  return (
    first(flags.model, switchesAgent ? undefined : file.model) ??
    getAgent(agent)?.defaultModel ??
    "opencode/big-pickle"
  );
};

/**
 * Resolve the effective settings. A model from the config file only applies
 * when the effective agent still matches it: overriding `--agent` on the CLI
 * must not keep the previous agent's model id.
 */
export const resolveOrchestrateConfig = (params: {
  readonly flags?: OrchestrateFlags;
  readonly file?: OrchestrateFileConfig;
  readonly detectedVcs?: "git" | "jj";
}): OrchestrateConfig => {
  const flags = params.flags ?? {};
  const file = params.file ?? {};
  const agent = resolveAgent(flags, file);
  const model = resolveModel(flags, file, agent);
  return {
    agents: Math.max(1, Math.floor(flags.agents ?? DEFAULT_AGENTS)),
    agent,
    model,
    sandbox:
      first(flags.sandbox, file.sandboxProvider) ?? defaultSandboxProvider(),
    issueTracker: file.issueTracker,
    template: file.template,
    vcs: flags.vcs ?? file.vcs ?? params.detectedVcs ?? "jj",
    port: flags.port,
    maxIterations: Math.max(
      1,
      Math.floor(flags.maxIterations ?? DEFAULT_MAX_ITERATIONS),
    ),
    reviewAgent: flags.reviewAgent ?? file.reviewAgent ?? DEFAULT_REVIEW_AGENT,
    packageCaches: file.packageCaches,
  };
};

/** The repository enclosing `cwd`, or nothing when it is not in one. */
export const detectVcs = (cwd: string): Effect.Effect<Vcs | undefined> =>
  detectRepoVcs(cwd);

/**
 * Git asks `git status --porcelain` through the existing worktree helper. jj
 * has no equivalent clean-tree helper, so this uses the host jj command seam
 * to check that `jj diff --stat` is empty in the working copy.
 */
export const assertCleanWorkingTree = (
  cwd: string,
  vcs: "git" | "jj",
): Effect.Effect<void, OrchestrateError> => {
  const dirty = (message: string) =>
    new OrchestrateError({
      message: `${message} Commit or stash your changes before orchestrating.`,
    });
  return vcs === "jj"
    ? jjCommandRunnerService()
        .run(["diff", "--stat"], cwd)
        .pipe(
          Effect.map((output) => output.trim().length > 0),
          Effect.mapError(
            (error) =>
              new OrchestrateError({
                message: `Could not check the Jujutsu working copy: ${error.message}`,
              }),
          ),
          Effect.flatMap((hasChanges) =>
            hasChanges
              ? Effect.fail(
                  dirty("The Jujutsu working copy has uncommitted changes."),
                )
              : Effect.void,
          ),
        )
    : WorktreeManager.hasUncommittedChanges(cwd).pipe(
        Effect.mapError(
          (error) =>
            new OrchestrateError({
              message: `Could not check the Git working tree: ${error.message}`,
            }),
        ),
        Effect.flatMap((hasChanges) =>
          hasChanges
            ? Effect.fail(
                dirty("The Git working tree has uncommitted changes."),
              )
            : Effect.void,
        ),
      );
};
