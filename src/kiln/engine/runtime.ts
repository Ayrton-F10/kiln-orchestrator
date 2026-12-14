import { NodeContext } from "@effect/platform-node";
import { Effect } from "effect";
import {
  buildImage as buildDockerImageEffect,
  removeImage as removeDockerImageEffect,
} from "../../DockerLifecycle.js";
import {
  buildImage as buildPodmanImageEffect,
  removeImage as removePodmanImageEffect,
} from "../../PodmanLifecycle.js";
import { readDeclaredEnv, resolveEnv } from "../../EnvResolver.js";
import { hostGit } from "../../hostGit.js";
import { detectRepoVcs, ensureRepository } from "../vcs.js";
import type { Vcs } from "../vcs.js";

import {
  agentCliWarning as agentCliWarningEffect,
  isOnHostPath,
} from "../../InitService.js";
import type { AgentEntry, SandboxProviderEntry } from "../../InitService.js";

export type { Vcs } from "../vcs.js";
export { mergeProviderEnv } from "../../mergeProviderEnv.js";
export { defaultImageName } from "../../mountUtils.js";
export {
  registerShutdown,
  suspendSignalShutdown,
} from "../../shutdownRegistry.js";
export type { ShutdownCallback } from "../../shutdownRegistry.js";

const node = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
  Effect.runPromise(effect);

/** Run a hardened host git command and return its stdout. */
export const runHostGit = (
  args: readonly string[],
  cwd: string,
): Promise<string> =>
  node(hostGit(args, cwd).pipe(Effect.provide(NodeContext.layer)));

/** Detect the repository's VCS, preferring Jujutsu. */
export const detectVcs = (cwd: string): Promise<Vcs | undefined> =>
  node(detectRepoVcs(cwd).pipe(Effect.provide(NodeContext.layer)));

/** Make `cwd` usable with `vcs`, creating a repository when none exists. */
export const ensureVcsRepo = (cwd: string, vcs: Vcs): Promise<Vcs> =>
  node(ensureRepository(cwd, vcs).pipe(Effect.provide(NodeContext.layer)));

/** The env vars `.sandcastle/.env` declares, with their file values. */
export const readDeclaredProjectEnv = (
  repoDir: string,
): Promise<Record<string, string>> =>
  node(readDeclaredEnv(repoDir).pipe(Effect.provide(NodeContext.layer)));

/** Resolve the project's env vars with the host environment as fallback. */
export const resolveProjectEnv = (
  repoDir: string,
): Promise<Record<string, string>> =>
  node(resolveEnv(repoDir).pipe(Effect.provide(NodeContext.layer)));

/** True when `command` is found in the host `PATH`. */
export const isCommandOnHostPath = (command: string): Promise<boolean> =>
  node(isOnHostPath(command).pipe(Effect.provide(NodeContext.layer)));

/** A warning when a native-provider agent CLI is missing from the host. */
export const agentCliWarning = (
  agent: AgentEntry,
  sandboxProvider: SandboxProviderEntry,
): Promise<string | undefined> =>
  node(
    agentCliWarningEffect(agent, sandboxProvider).pipe(
      Effect.provide(NodeContext.layer),
    ),
  );

/** Build the Docker image for a project. */
export const buildDockerImage = (
  imageName: string,
  dockerfileDir: string,
  options?: {
    readonly dockerfile?: string;
    readonly buildArgs?: Record<string, string>;
  },
): Promise<void> =>
  node(buildDockerImageEffect(imageName, dockerfileDir, options));

/** Remove a Docker image. */
export const removeDockerImage = (imageName: string): Promise<void> =>
  node(removeDockerImageEffect(imageName));

/** Build the Podman image for a project. */
export const buildPodmanImage = (
  imageName: string,
  containerfileDir: string,
  options?: { readonly containerfile?: string },
): Promise<void> =>
  node(buildPodmanImageEffect(imageName, containerfileDir, options));

/** Remove a Podman image. */
export const removePodmanImage = (imageName: string): Promise<void> =>
  node(removePodmanImageEffect(imageName));
