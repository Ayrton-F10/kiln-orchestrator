import { Data } from "effect";

/** Stable Kiln error shapes for the host adapter boundary. */

/** Command execution failed in a sandbox session. */
export class ExecError extends Data.TaggedError("ExecError")<{
  readonly message: string;
  readonly command: string;
  readonly exitCode?: number;
}> {}

/** File copy between host and sandbox failed. */
export class CopyError extends Data.TaggedError("CopyError")<{
  readonly message: string;
}> {}

/** Docker infrastructure operation failed. */
export class DockerError extends Data.TaggedError("DockerError")<{
  readonly message: string;
}> {}

/** Podman infrastructure operation failed. */
export class PodmanError extends Data.TaggedError("PodmanError")<{
  readonly message: string;
}> {}

/** A container image to act on does not exist. */
export class ImageNotFoundError extends Data.TaggedError("ImageNotFoundError")<{
  readonly message: string;
}> {}

/** .sandcastle/ config directory missing. */
export class ConfigDirError extends Data.TaggedError("ConfigDirError")<{
  readonly message: string;
}> {}

/** Initialization or setup operation failed. */
export class InitError extends Data.TaggedError("InitError")<{
  readonly message: string;
}> {}

/** A host-side git command failed. */
export class HostGitError extends Data.TaggedError("HostGitError")<{
  readonly message: string;
}> {}
