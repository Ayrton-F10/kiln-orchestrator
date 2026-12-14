import { NodeContext } from "@effect/platform-node";
import { Effect } from "effect";
import {
  initializeWorkspace as initializeWorkspaceEffect,
  readScaffoldConfig as readScaffoldConfigEffect,
  scaffold as scaffoldEffect,
} from "../../InitService.js";
import type {
  InitializeWorkspaceOptions,
  InitializeWorkspaceResult,
  ScaffoldConfig,
  ScaffoldOptions,
  ScaffoldResult,
} from "../../InitService.js";

export {
  addDependencyCommand,
  beadsVersionWarning,
  buildImageShellCommand,
  defaultSandboxProvider,
  detectPackageManager,
  getAgent,
  getIssueTracker,
  getNextStepsLines,
  getSandboxProvider,
  getTemplateDependencies,
  hostHasDependency,
  listAgents,
  listIssueTrackers,
  listSandboxProviderChoices,
  listSandboxProviders,
  listTemplates,
  parseBdVersion,
  sandboxProviderPreflightWarning,
} from "../../InitService.js";
export type {
  AgentEntry,
  InitializeWorkspaceOptions,
  InitializeWorkspaceResult,
  IssueTrackerEntry,
  PackageManager,
  ReviewAgent,
  SandboxProviderEntry,
  SandboxProviderImage,
  ScaffoldConfig,
  ScaffoldOptions,
  ScaffoldResult,
  TemplateMetadata,
} from "../../InitService.js";

/** Read `.sandcastle/config.json`, or `undefined` when it is missing. */
export const readScaffoldConfig = (
  repoDir: string,
): Promise<ScaffoldConfig | undefined> =>
  Effect.runPromise(
    readScaffoldConfigEffect(repoDir).pipe(Effect.provide(NodeContext.layer)),
  );

/** Write the scaffolded `.sandcastle/` files for the selected setup. */
export const scaffold = (
  repoDir: string,
  options: ScaffoldOptions,
): Promise<ScaffoldResult> =>
  Effect.runPromise(
    scaffoldEffect(repoDir, options).pipe(Effect.provide(NodeContext.layer)),
  );

/** Create or update a workspace without prompts. */
export const initializeWorkspace = (
  repoDir: string,
  options: InitializeWorkspaceOptions = {},
): Promise<InitializeWorkspaceResult> =>
  Effect.runPromise(
    initializeWorkspaceEffect(repoDir, options).pipe(
      Effect.provide(NodeContext.layer),
    ),
  );
