/**
 * Explain an agent failure that only happens inside a native sandbox.
 *
 * opencode's documented default is to talk to its background service. A native
 * sandbox (`bwrap()`, `seatbelt()`) shares the host's network namespace but not
 * its home, so the host's service still holds the managed port while the sandbox
 * cannot authenticate to it. opencode then reports a port conflict, which reads
 * as something to fix on the host. It is not: the sandbox needs a private
 * server, which Kiln now asks for. This hint applies when a project forced
 * `standalone: false`, or when an older provider is in use.
 */

/** opencode's own message when its managed service cannot take the port. */
const MANAGED_SERVICE = /managed service port|opencode service set port/iu;

const HINT =
  "opencode ran inside a native sandbox, which shares the host's network namespace but not its home. " +
  "The port belongs to the host's opencode background service, and the sandbox cannot authenticate to it, " +
  "so this is not a conflict to fix on the host. Kiln runs opencode with --standalone in a native sandbox; " +
  "remove an explicit `standalone: false` to let it.";

/**
 * Append the sandbox explanation when a managed-service failure came from a
 * native sandbox. Any other failure, and any failure on the host, is returned
 * unchanged.
 */
export const withNativeSandboxHint = (
  message: string,
  params: {
    readonly agentName: string;
    readonly nativeSandbox: boolean;
  },
): string =>
  params.nativeSandbox &&
  params.agentName === "opencode" &&
  MANAGED_SERVICE.test(message)
    ? `${message}\n\n${HINT}`
    : message;
