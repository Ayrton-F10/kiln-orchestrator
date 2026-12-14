// Kiln's narrow adapter over the execution engine.
//
// Kiln code imports engine facilities from here, never from engine internals
// or from upstream Sandcastle private files. The adapter turns the promise API
// into the Effect values Kiln composes and keeps the error shapes.

import { Effect } from "effect";
import {
  DockerError,
  InitError,
  PodmanError,
  agentCliWarning as agentCliWarningPromise,
  buildDockerImage,
  buildPodmanImage,
  detectVcs,
  ensureVcsRepo,
  initializeWorkspace as initializeWorkspacePromise,
  isCommandOnHostPath,
  readDeclaredProjectEnv,
  readScaffoldConfig as readScaffoldConfigPromise,
  removeDockerImage,
  removePodmanImage,
  resolveProjectEnv,
  scaffold as scaffoldPromise,
} from "./engine/index.js";
import type {
  AgentEntry,
  ImageNotFoundError,
  InitializeWorkspaceOptions,
  InitializeWorkspaceResult,
  SandboxProviderEntry,
  ScaffoldConfig,
  ScaffoldOptions,
  ScaffoldResult,
  Vcs,
} from "./engine/index.js";

export * from "./engine/index.js";
export { hostGit } from "./hostGitEffect.js";
export {
  jjCommandRunnerService,
  jjWorkspaceManagerService,
} from "./jj/service.js";

// The Kiln compatibility engine owns execution while upstream lacks the
// host-side VCS and behavior seams Kiln needs. Use the upstream public API
// where it is compatible instead of importing upstream private files.
export { Output } from "@ai-hero/sandcastle";
export type {
  OutputDefinition,
  OutputObjectDefinition,
  OutputStringDefinition,
} from "@ai-hero/sandcastle";
export { bwrap } from "../sandboxes/bwrap.js";
export { docker } from "../sandboxes/docker.js";
export { noSandbox } from "../sandboxes/no-sandbox.js";
export { podman } from "../sandboxes/podman.js";
export { seatbelt } from "../sandboxes/seatbelt.js";
export {
  sandboxProviderTag,
  startSandbox,
} from "./sandcastleSandbox.js";
export type {
  SandboxService,
  StartSandboxError,
  StartSandboxResult,
} from "./sandcastleSandbox.js";

/** The message from a rejected promise, error object or value. */
export const errorMessage = (cause: unknown): string => {
  if (cause instanceof Error) {
    return cause.message;
  }
  if (
    typeof cause === "object" &&
    cause !== null &&
    "message" in cause &&
    typeof cause.message === "string"
  ) {
    return cause.message;
  }
  return String(cause);
};

const trySandcastle = <A, Err>(
  call: () => Promise<A>,
  onError: (cause: unknown) => Err,
): Effect.Effect<A, Err> => Effect.tryPromise({ try: call, catch: onError });

export const detectRepoVcs = (cwd: string): Effect.Effect<Vcs | undefined> =>
  Effect.promise(() => detectVcs(cwd));

export const ensureRepository = (
  cwd: string,
  vcs: Vcs,
): Effect.Effect<Vcs, InitError> =>
  trySandcastle(
    () => ensureVcsRepo(cwd, vcs),
    (cause) => new InitError({ message: errorMessage(cause) }),
  );

export const resolveEnv = (
  repoDir: string,
): Effect.Effect<Record<string, string>> =>
  Effect.promise(() => resolveProjectEnv(repoDir));

export const readDeclaredEnv = (
  repoDir: string,
): Effect.Effect<Record<string, string>> =>
  Effect.promise(() => readDeclaredProjectEnv(repoDir));

export const isOnHostPath = (command: string): Effect.Effect<boolean> =>
  Effect.promise(() => isCommandOnHostPath(command));

export const agentCliWarning = (
  agent: AgentEntry,
  provider: SandboxProviderEntry,
): Effect.Effect<string | undefined> =>
  Effect.promise(() => agentCliWarningPromise(agent, provider));

export const readScaffoldConfig = (
  repoDir: string,
): Effect.Effect<ScaffoldConfig | undefined, InitError> =>
  trySandcastle(
    () => readScaffoldConfigPromise(repoDir),
    (cause) => new InitError({ message: errorMessage(cause) }),
  );

export const scaffold = (
  repoDir: string,
  options: ScaffoldOptions,
): Effect.Effect<ScaffoldResult, InitError> =>
  trySandcastle(
    () => scaffoldPromise(repoDir, options),
    (cause) => new InitError({ message: errorMessage(cause) }),
  );

export const initializeWorkspace = (
  repoDir: string,
  options?: InitializeWorkspaceOptions,
): Effect.Effect<InitializeWorkspaceResult, InitError> =>
  trySandcastle(
    () => initializeWorkspacePromise(repoDir, options),
    (cause) => new InitError({ message: errorMessage(cause) }),
  );

export const dockerBuildImage = (
  imageName: string,
  dockerfileDir: string,
  options?: {
    readonly dockerfile?: string;
    readonly buildArgs?: Record<string, string>;
  },
): Effect.Effect<void, DockerError> =>
  trySandcastle(
    () => buildDockerImage(imageName, dockerfileDir, options),
    (cause) => new DockerError({ message: errorMessage(cause) }),
  );

export const dockerRemoveImage = (
  imageName: string,
): Effect.Effect<void, DockerError | ImageNotFoundError> =>
  trySandcastle(
    () => removeDockerImage(imageName),
    (cause) => new DockerError({ message: errorMessage(cause) }),
  );

export const podmanBuildImage = (
  imageName: string,
  containerfileDir: string,
  options?: { readonly containerfile?: string },
): Effect.Effect<void, PodmanError> =>
  trySandcastle(
    () => buildPodmanImage(imageName, containerfileDir, options),
    (cause) => new PodmanError({ message: errorMessage(cause) }),
  );

export const podmanRemoveImage = (
  imageName: string,
): Effect.Effect<void, PodmanError | ImageNotFoundError> =>
  trySandcastle(
    () => removePodmanImage(imageName),
    (cause) => new PodmanError({ message: errorMessage(cause) }),
  );
