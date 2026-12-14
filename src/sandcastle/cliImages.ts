import { Command, Options } from "@effect/cli";
import { Effect, Option } from "effect";
import { join } from "node:path";
import { FileSystem } from "@effect/platform";
import {
  buildImage as dockerBuildImage,
  removeImage as dockerRemoveImage,
} from "../DockerLifecycle.js";
import {
  buildImage as podmanBuildImage,
  removeImage as podmanRemoveImage,
} from "../PodmanLifecycle.js";
import { Display } from "../Display.js";
import { ConfigDirError } from "../errors.js";
import { defaultImageName } from "../mountUtils.js";

const imageNameOption = Options.text("image-name").pipe(
  Options.withDescription("Image name"),
  Options.optional,
);

const resolveImageName = (
  cliFlag: Option.Option<string>,
  cwd: string,
): string => (Option.isSome(cliFlag) ? cliFlag.value : defaultImageName(cwd));

const requireSandcastleDir = (
  cwd: string,
): Effect.Effect<void, ConfigDirError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* fs
      .exists(join(cwd, ".sandcastle"))
      .pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      return yield* new ConfigDirError({
        message: "No .sandcastle/ found. Run `sandcastle init` first.",
      });
    }
  });

const uidBuildArgs = (): Record<string, string> => {
  const args: Record<string, string> = {};
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  if (uid !== undefined) {
    args.AGENT_UID = String(uid);
  }
  if (gid !== undefined) {
    args.AGENT_GID = String(gid);
  }
  return args;
};

const dockerfileOption = Options.file("dockerfile").pipe(
  Options.withDescription("Path to a custom Dockerfile"),
  Options.optional,
);

const buildImageCommand = Command.make(
  "build-image",
  { imageName: imageNameOption, dockerfile: dockerfileOption },
  ({ imageName, dockerfile }) =>
    Effect.gen(function* () {
      const d = yield* Display;
      const cwd = process.cwd();
      yield* requireSandcastleDir(cwd);
      const name = resolveImageName(imageName, cwd);
      yield* d.spinner(
        `Building Docker image ${name}...`,
        dockerBuildImage(name, join(cwd, ".sandcastle"), {
          buildArgs: uidBuildArgs(),
          ...(Option.isSome(dockerfile)
            ? { dockerfile: dockerfile.value }
            : {}),
        }),
      );
      yield* d.status(`Built ${name}.`, "success");
    }),
);

const removeImageCommand = Command.make(
  "remove-image",
  { imageName: imageNameOption },
  ({ imageName }) =>
    Effect.gen(function* () {
      const d = yield* Display;
      const cwd = process.cwd();
      const name = resolveImageName(imageName, cwd);
      yield* d.spinner(
        `Removing Docker image ${name}...`,
        dockerRemoveImage(name),
      );
      yield* d.status(`Removed ${name}.`, "success");
    }),
);

const dockerCommand = Command.make("docker", {}, () => Effect.void).pipe(
  Command.withDescription("Manage the Sandcastle Docker image"),
  Command.withSubcommands([buildImageCommand, removeImageCommand]),
);

const containerfileOption = Options.file("containerfile").pipe(
  Options.withDescription("Path to a custom Containerfile"),
  Options.optional,
);

const podmanBuildImageCommand = Command.make(
  "build-image",
  { imageName: imageNameOption, containerfile: containerfileOption },
  ({ imageName, containerfile }) =>
    Effect.gen(function* () {
      const d = yield* Display;
      const cwd = process.cwd();
      yield* requireSandcastleDir(cwd);
      const name = resolveImageName(imageName, cwd);
      yield* d.spinner(
        `Building Podman image ${name}...`,
        podmanBuildImage(
          name,
          join(cwd, ".sandcastle"),
          Option.isSome(containerfile)
            ? { containerfile: containerfile.value }
            : {},
        ),
      );
      yield* d.status(`Built ${name}.`, "success");
    }),
);

const podmanRemoveImageCommand = Command.make(
  "remove-image",
  { imageName: imageNameOption },
  ({ imageName }) =>
    Effect.gen(function* () {
      const d = yield* Display;
      const cwd = process.cwd();
      const name = resolveImageName(imageName, cwd);
      yield* d.spinner(
        `Removing Podman image ${name}...`,
        podmanRemoveImage(name),
      );
      yield* d.status(`Removed ${name}.`, "success");
    }),
);

const podmanCommand = Command.make("podman", {}, () => Effect.void).pipe(
  Command.withDescription("Manage the Sandcastle Podman image"),
  Command.withSubcommands([podmanBuildImageCommand, podmanRemoveImageCommand]),
);

export { dockerCommand, podmanCommand };
