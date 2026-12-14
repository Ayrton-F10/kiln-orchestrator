// Kiln's narrow adapter over the `@f10-io/sandcastle` public API.
//
// Kiln code imports Sandcastle execution facilities from here, never from
// Sandcastle internals. The adapter turns the package's promise API into the
// Effect values Kiln composes and keeps Sandcastle's error shapes.

import { Effect } from "effect";
import {
  DockerError,
  InitError,
  JjError,
  PodmanError,
  agentCliWarning as agentCliWarningPromise,
  buildDockerImage,
  buildPodmanImage,
  createJjWorkspaceApi,
  detectVcs,
  ensureVcsRepo,
  initializeWorkspace as initializeWorkspacePromise,
  isCommandOnHostPath,
  readDeclaredProjectEnv,
  readScaffoldConfig as readScaffoldConfigPromise,
  removeDockerImage,
  removePodmanImage,
  resolveProjectEnv,
  runHostGit,
  scaffold as scaffoldPromise,
} from "@f10-io/sandcastle";
import type {
  AgentEntry,
  ImageNotFoundError,
  InitializeWorkspaceOptions,
  InitializeWorkspaceResult,
  JjCommandRunnerOption,
  SandboxProviderEntry,
  ScaffoldConfig,
  ScaffoldOptions,
  ScaffoldResult,
  Vcs,
} from "@f10-io/sandcastle";

export * from "@f10-io/sandcastle";
export { bwrap } from "@f10-io/sandcastle/sandboxes/bwrap";
export { docker } from "@f10-io/sandcastle/sandboxes/docker";
export { noSandbox } from "@f10-io/sandcastle/sandboxes/no-sandbox";
export { podman } from "@f10-io/sandcastle/sandboxes/podman";
export { seatbelt } from "@f10-io/sandcastle/sandboxes/seatbelt";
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

const jjEffect = <A>(
  call: () => Promise<A>,
  args: readonly string[] = [],
): Effect.Effect<A, JjError> =>
  trySandcastle(
    call,
    (cause) => new JjError({ message: errorMessage(cause), args }),
  );

/** Effect-facing Jujutsu command runner backed by the public jj API. */
export const jjCommandRunnerService = (runner?: JjCommandRunnerOption) => {
  const api = createJjWorkspaceApi(runner);
  return {
    run: (
      args: readonly string[],
      cwd: string,
    ): Effect.Effect<string, JjError> =>
      jjEffect(() => api.run(args, cwd), args),
  };
};

/** Effect-facing Jujutsu workspace operations backed by the public API. */
export const jjWorkspaceManagerService = (runner?: JjCommandRunnerOption) => {
  const api = createJjWorkspaceApi(runner);
  return {
    validate: (cwd: string) => jjEffect(() => api.validate(cwd), ["validate"]),
    createWorkspace: (
      cwd: string,
      options?: { readonly name?: string; readonly baseRev?: string },
    ) =>
      jjEffect(() => api.createWorkspace(cwd, options), ["workspace", "add"]),
    snapshotWorkspace: (path: string) =>
      jjEffect(
        () => api.snapshotWorkspace(path),
        ["workspace", "update-stale"],
      ),
    getChanges: (
      revset: string,
      cwd: string,
      options?: {
        readonly workspaceName?: string;
        readonly includeDiffStat?: boolean;
      },
    ) => jjEffect(() => api.getChanges(revset, cwd, options), ["log"]),
    getDiff: (rev: string, cwd: string, stat?: boolean) =>
      jjEffect(() => api.getDiff(rev, cwd, stat), ["diff"]),
  };
};

/** Hardened host git command, failing with a message-bearing error. */
export const hostGit = (
  args: readonly string[],
  cwd: string,
): Effect.Effect<
  string,
  { readonly _tag: "HostGitError"; readonly message: string }
> =>
  trySandcastle(
    () => runHostGit(args, cwd),
    (cause) => ({
      _tag: "HostGitError" as const,
      message: errorMessage(cause),
    }),
  );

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
