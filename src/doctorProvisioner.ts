/**
 * The doctor's pi-provisioner bridge.
 *
 * The doctor must prepare a sandbox the same way a run does: through the
 * promise-based `SandboxProvisioner` hook. This module adapts the doctor's
 * Effect-based sandbox to that hook, and turns a failed provision into a
 * warning finding instead of a silent gap — the config checks that follow
 * should not be read as the cause of a catalog that never arrived.
 */

import { Data, Effect, Option, Ref, Runtime } from "effect";
import type { AgentProvider } from "./AgentProvider.js";
import type { DoctorCheck } from "./doctorReport.js";
import type {
  SandboxProvisionerInput,
  SandboxProvisionerSandbox,
} from "./extensions/SandboxProvisioner.js";
import { piProvisioner } from "./kiln/provision/pi/piProvisioner.js";
import type { SandboxService } from "./SandboxFactory.js";

/** The promise bridge a provisioner's `exec` and `copyIn` run their Effects on. */
type RunProvisioner = <A, E>(effect: Effect.Effect<A, E>) => Promise<A>;

/** A provisioner hook that threw or rejected; reported, never raised. */
class ProvisionerHookError extends Data.TaggedError("ProvisionerHookError")<{
  readonly cause: unknown;
}> {}

/** A caught failure, as one line the doctor can show. */
const describeFailure = (cause: unknown): string => {
  if (cause instanceof Error) {
    return cause.message;
  }
  if (typeof cause === "string") {
    return cause;
  }
  if (typeof cause === "object" && cause !== null) {
    const message: unknown = Reflect.get(cause, "message");
    if (typeof message === "string") {
      return message;
    }
  }
  return String(cause);
};

/**
 * The Effect-based sandbox service, adapted to the promise-based operations a
 * provisioner's `beforeAgentRun` hook uses. This mirrors the run's own adapter:
 * `exec` is narrowed to its stdout, and a non-zero exit resolves rather than
 * rejecting. The Effects run on the doctor's own runtime rather than a detached
 * default one, so tracing and configuration stay in scope.
 */
const toProvisionerSandbox = (
  sandbox: SandboxService,
  run: RunProvisioner,
): SandboxProvisionerSandbox => ({
  exec: (command) =>
    run(sandbox.exec(command)).then(({ stdout }) => ({ stdout })),
  copyIn: (hostPath, sandboxPath) => run(sandbox.copyIn(hostPath, sandboxPath)),
});

/** Invoke the provisioner as a run does, and report a failure as a warning. */
export const provisionSandbox = (params: {
  readonly sandbox: SandboxService;
  readonly agent: AgentProvider;
  readonly repoDir: string;
  readonly sandboxHomedir: string | undefined;
}): Effect.Effect<DoctorCheck | undefined> =>
  Effect.gen(function* () {
    const run = Runtime.runPromise(yield* Effect.runtime());
    // The handle reports a home only when its provider has one, and a run
    // builds the same input. The provisioner coalesces a missing home and an
    // explicit `undefined` alike (`input.sandboxHomedir ?? ""`), so the doctor
    // prepares the sandbox exactly as a run does either way.
    const input: SandboxProvisionerInput = {
      sandbox: toProvisionerSandbox(params.sandbox, run),
      agent: params.agent,
      repoDir: params.repoDir,
      sandboxHomedir: params.sandboxHomedir,
    };
    const failure = yield* Ref.make(Option.none<unknown>());
    // Invoke the hook as a run does: catch a synchronous throw, then await the
    // promise it returns, so an asynchronous `copyIn` has finished before the
    // checks below run. A failure is swallowed, and `catalogCheck` still
    // verifies the catalog arrived, so a hook that quietly doesn't finish is
    // caught there too.
    yield* Effect.try({
      try: () => piProvisioner.beforeAgentRun?.(input),
      catch: (cause) => new ProvisionerHookError({ cause }),
    }).pipe(
      Effect.flatMap((result) =>
        Effect.tryPromise({
          try: () => Promise.resolve(result),
          catch: (cause) => new ProvisionerHookError({ cause }),
        }),
      ),
      Effect.tapError((error) => Ref.set(failure, Option.some(error.cause))),
      Effect.orElseSucceed(() => undefined),
    );
    const cause = yield* Ref.get(failure);
    if (Option.isNone(cause)) {
      return undefined;
    }
    return {
      title: "sandbox provisioning",
      status: "warn",
      detail: `The pi catalog provisioner failed: ${describeFailure(cause.value)}.`,
      hint: "The checks below may fail because the sandbox wasn't prepared.",
    };
  });
