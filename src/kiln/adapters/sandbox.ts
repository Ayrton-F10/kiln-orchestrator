import { Effect } from "effect";
import { errorMessage } from "../errorMessage.js";
import {
  CopyError as CopyErrorClass,
  ExecError as ExecErrorClass,
} from "../errors.js";
import { startSandboxSession } from "../engine/sandboxSession.js";
import type {
  SandboxSession,
  StartSandboxSessionOptions,
} from "../engine/sandboxSession.js";
import type { SandboxProvider } from "@ai-hero/sandcastle";

export { CopyError, ExecError } from "../errors.js";
export type { ExecResult } from "@ai-hero/sandcastle";

const trySandcastle = <A, Err>(
  call: () => Promise<A>,
  onError: (cause: unknown) => Err,
): Effect.Effect<A, Err> => Effect.tryPromise({ try: call, catch: onError });

/** Whether a started sandbox is isolated, bind-mount or no-sandbox. */
export const sandboxProviderTag = (
  provider: SandboxProvider,
): "bind-mount" | "isolated" | "none" | undefined => {
  const record: unknown = provider;
  if (
    typeof record === "object" &&
    record !== null &&
    "tag" in record &&
    (record.tag === "bind-mount" ||
      record.tag === "isolated" ||
      record.tag === "none")
  ) {
    return record.tag;
  }
  return undefined;
};

/** Effect-facing sandbox operations Kiln's host tools need. */
export interface SandboxService {
  readonly exec: (
    command: string,
    options?: {
      readonly cwd?: string;
      readonly sudo?: boolean;
      readonly stdin?: string;
      readonly onLine?: (line: string) => void;
    },
  ) => Effect.Effect<
    {
      readonly stdout: string;
      readonly stderr: string;
      readonly exitCode: number;
    },
    ExecErrorClass
  >;
  readonly copyIn: (
    hostPath: string,
    sandboxPath: string,
  ) => Effect.Effect<void, CopyErrorClass>;
}

export interface StartSandboxResult {
  readonly handle: {
    readonly sandboxHomedir?: string;
    readonly close: () => Promise<void>;
  };
  readonly sandbox: SandboxService;
}

export interface StartSandboxError {
  readonly message: string;
}

const sandboxServiceFrom = (session: SandboxSession): SandboxService => ({
  exec: (command, options) =>
    trySandcastle(
      () => session.exec(command, options),
      (cause) =>
        new ExecErrorClass({
          message: errorMessage(cause),
          command,
        }),
    ),
  copyIn: (hostPath, sandboxPath) =>
    trySandcastle(
      () => session.copyIn(hostPath, sandboxPath),
      (cause) => new CopyErrorClass({ message: errorMessage(cause) }),
    ),
});

const startResultFrom = (session: SandboxSession): StartSandboxResult => ({
  handle: {
    ...(session.sandboxHomedir === undefined
      ? {}
      : { sandboxHomedir: session.sandboxHomedir }),
    close: session.close,
  },
  sandbox: sandboxServiceFrom(session),
});

/** Start a sandbox for a Kiln host tool, with Effect-facing operations. */
export const startSandbox = (
  options: StartSandboxSessionOptions,
): Effect.Effect<StartSandboxResult, StartSandboxError> =>
  trySandcastle(
    () =>
      startSandboxSession(options).then((session) => startResultFrom(session)),
    (cause) => ({ message: errorMessage(cause) }),
  );
