// Container image lifecycle: build and remove Docker and Podman images.

import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { Effect } from "effect";
import {
  DockerError as DockerErrorClass,
  PodmanError as PodmanErrorClass,
} from "../errors.js";
import type { ImageNotFoundError } from "../errors.js";

export { DockerError, PodmanError } from "../errors.js";

/** The image information the init flow prints a build command for. */
export interface SandboxProviderImage {
  readonly containerfileName: string;
  readonly cliNamespace: string;
}

/**
 * Derive the default image name from the repo directory.
 * Returns `sandcastle:<dir-name>` where dir-name is the last path segment,
 * lowercased and sanitized for image tag rules.
 */
export const defaultImageName = (repoDir: string): string => {
  const dirName =
    repoDir
      .replaceAll(/[\\/]+$/gu, "")
      .split(/[\\/]/u)
      .pop() ?? "local";
  const sanitized = dirName
    .toLowerCase()
    .replaceAll(/[^a-z0-9_.-]/gu, (char) => "-".repeat(char.length));
  return `sandcastle:${sanitized || "local"}`;
};

/** The `kiln <provider> build-image` command for the scaffolded image. */
export const buildImageShellCommand = (
  image: SandboxProviderImage,
  imageName?: string,
): string =>
  `sandcastle ${image.cliNamespace} build-image${
    imageName === undefined ? "" : ` --image-name ${imageName}`
  }`;

const MAX_BUFFER = 10 * 1024 * 1024;

type EngineErrorType<E extends { readonly message: string }> = new (args: {
  readonly message: string;
}) => E;

const engineFailure = <E extends { readonly message: string }>(params: {
  readonly engine: "docker" | "podman";
  readonly args: readonly string[];
  readonly stderr: string;
  readonly error: Error;
  readonly ErrorType: EngineErrorType<E>;
}): E =>
  new params.ErrorType({
    message: `${params.engine} ${params.args[0] ?? ""} failed: ${params.stderr || params.error.message}`,
  });

const execEngine = <E extends { readonly message: string }>(
  engine: "docker" | "podman",
  args: readonly string[],
  ErrorType: EngineErrorType<E>,
): Effect.Effect<string, E> =>
  Effect.async((resume) => {
    execFile(
      engine,
      [...args],
      { maxBuffer: MAX_BUFFER },
      (error, stdout, stderr) => {
        resume(
          error === null
            ? Effect.succeed(stdout)
            : Effect.fail(
                engineFailure({ engine, args, stderr, error, ErrorType }),
              ),
        );
      },
    );
  });

const dockerArgs = (
  imageName: string,
  dockerfileDir: string,
  options?: {
    readonly dockerfile?: string;
    readonly buildArgs?: Record<string, string>;
  },
): string[] => {
  const buildArgFlags = Object.entries(options?.buildArgs ?? {}).flatMap(
    ([key, value]) => ["--build-arg", `${key}=${value}`],
  );
  const dockerfile = options?.dockerfile;
  const buildContext =
    dockerfile !== undefined && dockerfile !== ""
      ? ["-f", resolve(dockerfile), process.cwd()]
      : [resolve(dockerfileDir)];
  return ["build", "-t", imageName, ...buildArgFlags, ...buildContext];
};

export const dockerBuildImage = (
  imageName: string,
  dockerfileDir: string,
  options?: {
    readonly dockerfile?: string;
    readonly buildArgs?: Record<string, string>;
  },
): Effect.Effect<void, DockerErrorClass> =>
  execEngine(
    "docker",
    dockerArgs(imageName, dockerfileDir, options),
    DockerErrorClass,
  ).pipe(Effect.asVoid);

export const dockerRemoveImage = (
  imageName: string,
): Effect.Effect<void, DockerErrorClass | ImageNotFoundError> =>
  execEngine("docker", ["rmi", imageName], DockerErrorClass).pipe(
    Effect.asVoid,
    Effect.catchAll((error) =>
      error.message.includes("No such image")
        ? Effect.fail(
            new DockerErrorClass({
              message: `Docker image '${imageName}' does not exist, so there is nothing to remove.`,
            }),
          )
        : Effect.fail(error),
    ),
  );

export const podmanBuildImage = (
  imageName: string,
  containerfileDir: string,
  options?: { readonly containerfile?: string },
): Effect.Effect<void, PodmanErrorClass> => {
  const containerfile = options?.containerfile;
  const buildContext =
    containerfile !== undefined && containerfile !== ""
      ? ["-f", resolve(containerfile), process.cwd()]
      : [resolve(containerfileDir)];
  return execEngine(
    "podman",
    ["build", "-t", imageName, ...buildContext],
    PodmanErrorClass,
  ).pipe(Effect.asVoid);
};

export const podmanRemoveImage = (
  imageName: string,
): Effect.Effect<void, PodmanErrorClass | ImageNotFoundError> =>
  execEngine("podman", ["rmi", imageName], PodmanErrorClass).pipe(
    Effect.asVoid,
    Effect.catchAll((error) =>
      error.message.includes("image not known")
        ? Effect.fail(
            new PodmanErrorClass({
              message: `Podman image '${imageName}' does not exist, so there is nothing to remove.`,
            }),
          )
        : Effect.fail(error),
    ),
  );
