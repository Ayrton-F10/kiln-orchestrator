// Internal execution engine compatibility layer derived from the Sandcastle
// fork (MIT). Kiln owns this module and uses it for Jujutsu workspaces and
// host-side engine features that the upstream public API does not expose yet.
// It is not a package, has no npm publication, and is not exported publicly.

export { run } from "../../run.js";
export { defaultSandboxProvider } from "../../InitService.js";
export {
  packageCacheDirs,
  packageManagerFor,
  projectPackageCaches,
  toolchainsFor,
} from "../../projectToolchain.js";
export type {
  PackageCacheTool,
  ProjectPackageManager,
  ProjectToolchain,
} from "../../projectToolchain.js";
export { projectDockerfileToolchains } from "../../projectDockerfile.js";
export type { DockerfileToolchains } from "../../projectDockerfile.js";
export { packageCacheMounts } from "../../packageCaches.js";
export type {
  PackageCacheSetting,
  ResolvedPackageCache,
} from "../../packageCaches.js";
export type {
  RunOptions,
  RunResult,
  LoggingOption,
  IterationResult,
  IterationUsage,
  ContextWindow,
  Timeouts,
} from "../../run.js";
export { interactive } from "../../interactive.js";
export type {
  InteractiveOptions,
  InteractiveResult,
} from "../../interactive.js";
export { createSandbox } from "../../createSandbox.js";
export type {
  CreateSandboxOptions,
  Sandbox,
  SandboxRunOptions,
  SandboxRunResult,
  ResumeSandboxRunResultOptions,
  SandboxInteractiveOptions,
  SandboxInteractiveResult,
  SandboxExecOptions,
  CloseResult,
} from "../../createSandbox.js";
export { createWorktree } from "../../createWorktree.js";
export type {
  CreateWorktreeOptions,
  Worktree,
  WorktreeBranchStrategy,
  WorktreeInteractiveOptions,
  WorktreeRunOptions,
  WorktreeRunResult,
  WorktreeCreateSandboxOptions,
} from "../../createWorktree.js";
export type { PromptArgs } from "../../PromptArgumentSubstitution.js";
export type { AgentStreamEvent } from "../../AgentStreamEmitter.js";
export type { VcsChange } from "../../extensions/types.js";
export {
  transferClaudeSession,
  transferCodexSession,
  encodeProjectPath,
  claudeHostSessionPath,
  claudeSandboxSessionPath,
  findClaudeSessionOnHost,
  findCodexSessionOnHost,
} from "../../SessionStore.js";
export type { HostSessionLookup } from "../../SessionStore.js";
export type { SandboxHooks } from "../../SandboxLifecycle.js";
export type { MountConfig } from "../../MountConfig.js";
export { Output, StructuredOutputError } from "../../Output.js";
export type {
  OutputDefinition,
  OutputObjectDefinition,
  OutputStringDefinition,
} from "../../Output.js";
export { CwdError } from "../../CwdError.js";
export type { ForkNotSupportedError } from "../../ForkNotSupportedError.js";
export { SyncOutPathError } from "../../SyncOutPathError.js";
export { NativeInteractiveNotSupportedError } from "../../nativeSandboxProvider.js";
export { NativeSandboxUnavailableError } from "../../NativeSandboxUnavailableError.js";
export {
  shellEscape,
  claudeCode,
  codex,
  copilot,
  cursor,
  opencode,
  pi,
} from "../../AgentProvider.js";
export type {
  AgentProvider,
  AgentCommandOptions,
  PrintCommand,
  ClaudeCodeOptions,
  CodexOptions,
  CopilotOptions,
  CursorOptions,
  OpenCodeOptions,
  PiOptions,
} from "../../AgentProvider.js";
export {
  createBindMountSandboxProvider,
  createIsolatedSandboxProvider,
} from "../../SandboxProvider.js";
export type {
  SandboxProvider,
  BindMountSandboxProvider,
  IsolatedSandboxProvider,
  NoSandboxProvider,
  BindMountSandboxHandle,
  IsolatedSandboxHandle,
  NoSandboxHandle,
  InteractiveExecOptions,
  ExecResult,
  BindMountCreateOptions,
  BindMountSandboxProviderConfig,
  IsolatedCreateOptions,
  IsolatedSandboxProviderConfig,
  BranchStrategy,
  BindMountBranchStrategy,
  IsolatedBranchStrategy,
  NoSandboxBranchStrategy,
  HeadBranchStrategy,
  MergeToHeadBranchStrategy,
  NamedBranchStrategy,
} from "../../SandboxProvider.js";
export type {
  CapturedRunDiff,
  RunDiffCapture,
  RunDiffObserver,
  RunDiffSource,
} from "../../RunDiff.js";
export { canonicalIssueRef, parseIssueRef } from "../../issueRef.js";
export type { ParsedIssueRef } from "../../issueRef.js";

// Shared engine helpers exposed for host tools.
export type { HostGitError } from "./errors.js";
export {
  ConfigDirError,
  CopyError,
  DockerError,
  ExecError,
  ImageNotFoundError,
  InitError,
  JjError,
  PodmanError,
  SyncError,
  WorktreeError,
} from "./errors.js";
export {
  addDependencyCommand,
  beadsVersionWarning,
  buildImageShellCommand,
  detectPackageManager,
  getAgent,
  getIssueTracker,
  getNextStepsLines,
  getSandboxProvider,
  getTemplateDependencies,
  hostHasDependency,
  initializeWorkspace,
  listAgents,
  listIssueTrackers,
  listSandboxProviderChoices,
  listSandboxProviders,
  listTemplates,
  parseBdVersion,
  readScaffoldConfig,
  sandboxProviderPreflightWarning,
  scaffold,
} from "./init.js";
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
} from "./init.js";
export { createJjWorkspaceApi } from "../jj/api.js";
export type {
  JjChangeInfo,
  JjChangeQueryOptions,
  JjCommandRunnerOption,
  JjValidation,
  JjWorkspace,
  JjWorkspaceApi,
} from "../jj/api.js";
export {
  agentCliWarning,
  buildDockerImage,
  buildPodmanImage,
  defaultImageName,
  detectVcs,
  ensureVcsRepo,
  isCommandOnHostPath,
  mergeProviderEnv,
  readDeclaredProjectEnv,
  registerShutdown,
  removeDockerImage,
  removePodmanImage,
  resolveProjectEnv,
  runHostGit,
  suspendSignalShutdown,
} from "./runtime.js";
export type { ShutdownCallback, Vcs } from "./runtime.js";
export { startSandboxSession } from "./sandboxSession.js";
export type {
  SandboxSession,
  SandboxSessionExecOptions,
  SandboxSessionExecResult,
  StartSandboxSessionOptions,
} from "./sandboxSession.js";
export type { MountEntry } from "../../SandboxFactory.js";
