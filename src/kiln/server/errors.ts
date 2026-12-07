import { Data } from "effect";

/** The server discovery file could not be encoded, read, written or removed. */
export class ServerDiscoveryError extends Data.TaggedError(
  "ServerDiscoveryError",
)<{
  readonly message: string;
}> {}

/** A durable workspace store read, write, or decode failed. */
export class StoreError extends Data.TaggedError("StoreError")<{
  readonly message: string;
  /** The store file or directory the operation worked on, when known. */
  readonly path?: string;
  /** The store operation that failed, such as "append" or "snapshot". */
  readonly operation: string;
}> {}

/** The message from an unknown cause, for a tagged error. */
export const describeCause = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/**
 * The server lock file could not be read, written or taken over. The message
 * names the path and the underlying failure; callers surface it and let the
 * operator retry.
 */
export class ServerLockError extends Data.TaggedError("ServerLockError")<{
  readonly message: string;
}> {}

/** Starting or stopping the local Kiln server failed. */
export class ServerBootstrapError extends Data.TaggedError(
  "ServerBootstrapError",
)<{
  readonly message: string;
}> {}
