import { FileSystem } from "@effect/platform";
import { Data, Effect, Schema } from "effect";
import { join } from "node:path";
import { z } from "zod";
import {
  defaultSandboxProvider,
  getAgent,
} from "../kiln/adapters/projectCatalog.js";
import type { PackageCacheSetting } from "../kiln/adapters/projectDependencies.js";

import { detectRepoVcs } from "../kiln/adapters/hostEnvironment.js";
import type { Vcs } from "../kiln/adapters/hostEnvironment.js";
import { hostGit } from "../kiln/adapters/hostGit.js";

import { jjCommandRunnerService } from "../kiln/jj/service.js";
import { cascadeProjectConfigSchema } from "./cascade/config.js";
import type { CascadeConfig } from "./cascade/config.js";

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
  readonly direct?: boolean;
  readonly bookmark?: string;
  /** Issue reference this orchestration implements (e.g. "owner/repo#123"). */
  readonly issue?: string;
  /** Hand a failed deliverable to the supervisor. Default: true. */
  readonly supervisor?: boolean;
  /** Model for the supervisor; empty derives it from the worker model. */
  readonly supervisorModel?: string;
  /** Use the embedded dashboard instead of the local Kiln server. */
  readonly local?: boolean;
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
  /** Hand a failed deliverable to the supervisor. Default: true. */
  readonly supervisor?: boolean;
  /** Model for the supervisor; empty derives it from the worker model. */
  readonly supervisorModel?: string;
  /** The package caches the project shares with its sandboxes. */
  readonly packageCaches?: PackageCacheSetting;
  /** Route agent calls through a Cascade gateway when set. */
  readonly cascade?: CascadeConfig;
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
  /** Hand a failed deliverable to the supervisor. Default: true. */
  readonly supervisor: boolean;
  /** Model for the supervisor; empty derives it from the worker model. */
  readonly supervisorModel: string;
  /** The package caches the project's sandboxes share with the host. */
  readonly packageCaches: PackageCacheSetting | undefined;
  /** Route agent calls through a Cascade gateway when set. */
  readonly cascade: CascadeConfig | undefined;
  /** Use the embedded dashboard instead of the local Kiln server. */
  readonly local: boolean;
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
  readonly reviewedRevision?: string;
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
  supervisor: z.boolean().optional(),
  supervisorModel: z.string().optional(),
  packageCaches: z.union([z.boolean(), z.array(z.string())]).optional(),
  cascade: cascadeProjectConfigSchema.optional(),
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
    const parsed = yield* Schema.decodeUnknown(
      Schema.parseJson(Schema.Unknown),
    )(text).pipe(
      Effect.mapError(
        (error) =>
          new OrchestrateError({
            message: `${configPath(cwd)} is not valid JSON: ${describeError(error)}`,
          }),
      ),
    );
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
    supervisor: flags.supervisor ?? file.supervisor ?? true,
    supervisorModel: first(flags.supervisorModel, file.supervisorModel) ?? "",
    packageCaches: file.packageCaches,
    cascade: file.cascade,
    local: flags.local ?? false,
  };
};

/** The repository enclosing `cwd`, or nothing when it is not in one. */
export const detectVcs = (cwd: string): Effect.Effect<Vcs | undefined> =>
  detectRepoVcs(cwd);

/** Generated dashboard and orchestration files that do not make a tree dirty. */
export const isKilnOutputPath = (path: string): boolean =>
  /^\.sandcastle\/(?:dashboard-state\.(?:json|lock|corrupt-[^/]+\.json)$|(?:dashboard-ids|logs|reviews|workspaces|worktrees)\/|orchestrate-[^/]+\.(?:md|json)$)/u.test(
    path,
  );

/** Dashboard scaffolding can leave new setup files before the first launch. */
export const assertCleanWorkingTree = (
  cwd: string,
  vcs: "git" | "jj",
): Effect.Effect<void, OrchestrateError> => {
  const jj = vcs === "jj";
  const status: Effect.Effect<string, { readonly message: string }> = jj
    ? jjCommandRunnerService().run(["diff", "--summary"], cwd)
    : hostGit(["status", "--porcelain=v1", "--untracked-files=all"], cwd);
  return status.pipe(
    Effect.mapError(
      (error) =>
        new OrchestrateError({
          message: `Could not check the working copy: ${error.message}`,
        }),
    ),
    Effect.flatMap((output) => {
      const hasChanges = output
        .split("\n")
        .filter(Boolean)
        .some((entry) => {
          const path = entry.slice(jj ? 2 : 3);
          const added = entry.startsWith(jj ? "A " : "?? ");
          return (
            !isKilnOutputPath(path) &&
            !(added && path.startsWith(".sandcastle/"))
          );
        });
      return hasChanges
        ? Effect.fail(
            new OrchestrateError({
              message: `The ${jj ? "Jujutsu working copy" : "Git working tree"} has uncommitted changes. Commit or stash your changes before orchestrating.`,
            }),
          )
        : Effect.void;
    }),
  );
};
