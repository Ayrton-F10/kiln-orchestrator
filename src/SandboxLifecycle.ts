import { Effect } from "effect";
import type { Display } from "./Display.js";
import type { ExecError, HookTimeoutError, SandboxError } from "./errors.js";
import { runHostHook } from "./sandboxSetup.js";
import type { SandboxService } from "./SandboxFactory.js";
import { withJjLifecycle } from "./kiln/jj/JjSandboxLifecycle.js";
import { withGitLifecycle } from "./GitSandboxLifecycle.js";
import type {
  SandboxContext,
  SandboxLifecycleOptions,
  SandboxLifecycleResult,
} from "./SandboxLifecycleTypes.js";

export type {
  SandboxContext,
  SandboxHooks,
  SandboxLifecycleOptions,
  SandboxLifecycleResult,
} from "./SandboxLifecycleTypes.js";

/**
 * Runs an array of host-side hook commands sequentially.
 * Each command runs on the host with the given cwd.
 * Fails fast on non-zero exit.
 */
export const runHostHooks = (
  hooks: readonly {
    readonly command: string;
    readonly timeoutMs?: number;
  }[],
  cwd: string,
  signal?: AbortSignal,
): Effect.Effect<void, ExecError | HookTimeoutError> =>
  Effect.gen(function* () {
    for (const hook of hooks) {
      yield* runHostHook(hook, cwd, signal);
    }
  });

export const withSandboxLifecycle = <A>(
  options: SandboxLifecycleOptions,
  sandbox: SandboxService,
  work: (ctx: SandboxContext) => Effect.Effect<A, SandboxError, Display>,
): Effect.Effect<SandboxLifecycleResult<A>, SandboxError, Display> =>
  options.vcs === "jj"
    ? withJjLifecycle(options, sandbox, work)
    : withGitLifecycle(options, sandbox, work);
