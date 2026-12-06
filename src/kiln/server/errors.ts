import { Data } from "effect";

/** The server discovery file could not be encoded, read, written or removed. */
export class ServerDiscoveryError extends Data.TaggedError(
  "ServerDiscoveryError",
)<{
  readonly message: string;
}> {}
